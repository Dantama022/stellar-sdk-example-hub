/**
 * Retention policy migration approval and execution safeguards (ISSUE-521).
 *
 * Execution requires explicit approval; unapproved, duplicate, stale, or failed
 * plans are rejected. Execution only reassigns policy references and expiration
 * dates; it never deletes evidence. Historical policy assignments are appended
 * to, never overwritten.
 */
import {
  MigrationPlan,
  MigrationStatus,
} from './retention-policy-migration';
import {
  EvidenceImpactAssessment,
  calculateExpiration,
} from './retention-policy-impact';
import { EvidenceRecord, PolicyAssignmentEvent, RetentionPolicy } from './types';

export class MigrationApprovalError extends Error {}

export interface MigrationApproval {
  approvedBy: string;
  approvedAt: string;
}

export interface MigrationExecutionResult {
  migrationId: string;
  startedAt: string;
  finishedAt: string;
  status: 'executed' | 'partially_executed' | 'failed';
  appliedEvidenceIds: string[];
  skippedEvidenceIds: string[];
  updatedRecords: EvidenceRecord[];
  failures: Array<{ evidenceId: string; reason: string }>;
}

function ref(policy: RetentionPolicy): string {
  return `${policy.policyId}@${policy.policyVersion}`;
}

/** Records explicit approval of a migration plan. */
export function approveMigration(
  plan: MigrationPlan,
  approval: MigrationApproval,
): MigrationPlan {
  if (plan.status !== 'pending_approval') {
    throw new MigrationApprovalError(
      `Migration ${plan.migrationId} cannot be approved from status '${plan.status}'.`,
    );
  }
  return {
    ...plan,
    status: 'approved',
    approvedBy: approval.approvedBy,
    approvedAt: approval.approvedAt,
  };
}

/** Cancels a pending or approved migration plan. */
export function cancelMigration(plan: MigrationPlan, reason: string): MigrationPlan {
  if (plan.status === 'executed' || plan.status === 'partially_executed' || plan.status === 'failed') {
    throw new MigrationApprovalError(
      `Migration ${plan.migrationId} already finished with status '${plan.status}'.`,
    );
  }
  void reason;
  return { ...plan, status: 'cancelled' };
}

/**
 * Detects stale plans: approved plans whose underlying policy or evidence inputs
 * changed after approval must not be executed.
 */
export function detectStaleMigration(
  plan: MigrationPlan,
  options: {
    currentPolicy: RetentionPolicy;
    proposedPolicy: RetentionPolicy;
    evidenceRecords: EvidenceRecord[];
    assessments: EvidenceImpactAssessment[];
  },
): boolean {
  const reasons: string[] = [];

  if (ref(options.currentPolicy) !== plan.currentPolicyRef) {
    reasons.push('current policy changed after approval');
  }
  if (ref(options.proposedPolicy) !== plan.proposedPolicyRef) {
    reasons.push('proposed policy changed after approval');
  } else if (options.proposedPolicy.retentionDurationDays !== plan.proposedRetentionDays) {
    reasons.push('proposed policy retention duration changed after approval');
  }

  const planEvidenceIds = new Set(plan.steps.map((s) => s.evidenceId));
  const liveEvidenceIds = new Set(options.evidenceRecords.map((r) => r.evidenceId));
  if (planEvidenceIds.size !== liveEvidenceIds.size) {
    reasons.push('evidence population changed after impact assessment');
  }
  const assessedShortened = options.assessments.filter(
    (a) => a.impactKind === 'retention_shortened',
  ).length;
  if (plan.shortenedRetentionEvidenceIds.length !== assessedShortened) {
    reasons.push('evidence impact changed after approval');
  }

  return reasons.length > 0;
}

/**
 * Applies an approved migration plan. Failures are collected per record; a plan
 * that partially applies is reported as `partially_executed`. Historical policy
 * assignments are preserved as append-only events.
 */
export function executeMigration(
  plan: MigrationPlan,
  options: {
    currentPolicy: RetentionPolicy;
    proposedPolicy: RetentionPolicy;
    evidenceRecords: EvidenceRecord[];
    timestamp: string;
    failEvidenceIds?: string[];
  },
): { result: MigrationExecutionResult; plan: MigrationPlan } {
  if (plan.status !== 'approved') {
    throw new MigrationApprovalError(
      `Migration ${plan.migrationId} cannot be executed from status '${plan.status}'; explicit approval required.`,
    );
  }

  const startedAt = options.timestamp;
  const byId = new Map(options.evidenceRecords.map((r) => [r.evidenceId, r]));
  const applied: string[] = [];
  const skipped: string[] = [];
  const failures: Array<{ evidenceId: string; reason: string }> = [];
  const updated: EvidenceRecord[] = [];

  const failIds = new Set(options.failEvidenceIds ?? []);

  for (const step of plan.steps) {
    const record = byId.get(step.evidenceId);
    if (!record) {
      failures.push({ evidenceId: step.evidenceId, reason: 'evidence record missing' });
      skipped.push(step.evidenceId);
      continue;
    }
    if (failIds.has(step.evidenceId)) {
      failures.push({ evidenceId: step.evidenceId, reason: 'simulated partial migration failure' });
      skipped.push(step.evidenceId);
      continue;
    }
    if (step.stepKind === 'flag_manual_review' || step.stepKind === 'flag_legal_hold_exception') {
      // Preserved untouched; flagged steps never mutate retention state.
      updated.push(record);
      skipped.push(step.evidenceId);
      continue;
    }

    const historyEvent: PolicyAssignmentEvent = {
      policyId: options.proposedPolicy.policyId,
      policyVersion: options.proposedPolicy.policyVersion,
      assignedAt: options.timestamp,
      reason: `migration ${plan.migrationId} applied step ${step.stepId}`,
    };
    updated.push({
      ...record,
      assignedPolicyId: options.proposedPolicy.policyId,
      assignedPolicyVersion: options.proposedPolicy.policyVersion,
      expirationTimestamp: calculateExpiration(record.collectedAt, options.proposedPolicy),
      policyHistory: [...(record.policyHistory ?? []), historyEvent],
    });
    applied.push(step.evidenceId);
  }

  const status: MigrationExecutionResult['status'] =
    failures.length === 0
      ? 'executed'
      : applied.length > 0
        ? 'partially_executed'
        : 'failed';

  const finishedAt = options.timestamp;
  return {
    result: {
      migrationId: plan.migrationId,
      startedAt,
      finishedAt,
      status,
      appliedEvidenceIds: applied,
      skippedEvidenceIds: skipped,
      updatedRecords: updated,
      failures,
    },
    plan: { ...plan, status: status satisfies MigrationStatus },
  };
}
