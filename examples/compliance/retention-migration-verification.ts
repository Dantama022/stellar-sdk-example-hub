/**
 * Post-migration verification and reporting (ISSUE-521).
 *
 * Confirms migrated records reference the intended policy version and their
 * expiration dates match the plan, detects skipped or partially migrated
 * records, and produces a JSON reconciliation report.
 */
import { MigrationExecutionResult } from './retention-migration-approval';
import { MigrationPlan } from './retention-policy-migration';
import { calculateExpiration } from './retention-policy-impact';
import { EvidenceRecord, RetentionPolicy } from './types';

export interface VerificationFinding {
  evidenceId: string;
  check: 'policy_version_mismatch' | 'expiration_mismatch' | 'not_migrated' | 'policy_history_missing';
  detail: string;
}

export interface MigrationVerificationReport {
  migrationId: string;
  verifiedAt: string;
  expectedPolicyRef: string;
  migratedRecordCount: number;
  skippedRecordCount: number;
  findings: VerificationFinding[];
  consistent: boolean;
}

export interface MigrationJsonReport {
  migrationId: string;
  currentPolicyRef: string;
  proposedPolicyRef: string;
  affectedRecordCount: number;
  manualReviewEvidenceIds: string[];
  retentionChanges: {
    extended: string[];
    shortened: string[];
  };
  legalHoldEvidenceIds: string[];
  approval: { approvedBy: string | null; approvedAt: string | null };
  execution: {
    status: MigrationExecutionResult['status'];
    applied: string[];
    skipped: string[];
    failures: Array<{ evidenceId: string; reason: string }>;
  } | null;
  verification: {
    consistent: boolean;
    migratedRecordCount: number;
    skippedRecordCount: number;
    findings: VerificationFinding[];
  } | null;
}

function ref(policy: RetentionPolicy): string {
  return `${policy.policyId}@${policy.policyVersion}`;
}

/** Verifies executed migration results against the intended proposed policy. */
export function verifyMigration(
  plan: MigrationPlan,
  execution: MigrationExecutionResult,
  proposedPolicy: RetentionPolicy,
  recordsAfterMigration: EvidenceRecord[],
  verifiedAt: string,
): MigrationVerificationReport {
  const expectedRef = ref(proposedPolicy);
  const findings: VerificationFinding[] = [];

  const migratedIds = new Set(execution.appliedEvidenceIds);
  const byId = new Map(recordsAfterMigration.map((r) => [r.evidenceId, r]));

  const expectedToMigrate = plan.steps
    .filter((s) => s.stepKind !== 'flag_manual_review' && s.stepKind !== 'flag_legal_hold_exception')
    .map((s) => s.evidenceId);

  for (const evidenceId of expectedToMigrate) {
    const record = byId.get(evidenceId);
    if (!record || !migratedIds.has(evidenceId)) {
      findings.push({
        evidenceId,
        check: 'not_migrated',
        detail: 'Record was planned for migration but was not migrated.',
      });
      continue;
    }
    const actualRef =
      record.assignedPolicyId && record.assignedPolicyVersion
        ? `${record.assignedPolicyId}@${record.assignedPolicyVersion}`
        : null;
    if (actualRef !== expectedRef) {
      findings.push({
        evidenceId,
        check: 'policy_version_mismatch',
        detail: `Expected policy ${expectedRef} but record references ${actualRef}.`,
      });
    }
    const expectedExpiration = calculateExpiration(record.collectedAt, proposedPolicy);
    if (record.expirationTimestamp !== expectedExpiration) {
      findings.push({
        evidenceId,
        check: 'expiration_mismatch',
        detail: `Expected expiration ${expectedExpiration} but found ${record.expirationTimestamp}.`,
      });
    }
    const hasMigrationHistory = (record.policyHistory ?? []).some(
      (event) => event.policyVersion === proposedPolicy.policyVersion,
    );
    if (!hasMigrationHistory) {
      findings.push({
        evidenceId,
        check: 'policy_history_missing',
        detail: 'Historical policy assignment event was not preserved.',
      });
    }
  }

  return {
    migrationId: plan.migrationId,
    verifiedAt,
    expectedPolicyRef: expectedRef,
    migratedRecordCount: migratedIds.size,
    skippedRecordCount: execution.skippedEvidenceIds.length,
    findings,
    consistent: findings.length === 0,
  };
}

/** Produces the exportable JSON report for a migration run. */
export function buildMigrationJsonReport(
  plan: MigrationPlan,
  execution: MigrationExecutionResult | null,
  verification: MigrationVerificationReport | null,
): MigrationJsonReport {
  return {
    migrationId: plan.migrationId,
    currentPolicyRef: plan.currentPolicyRef,
    proposedPolicyRef: plan.proposedPolicyRef,
    affectedRecordCount: plan.affectedRecords,
    manualReviewEvidenceIds: plan.manualReviewEvidenceIds,
    retentionChanges: {
      extended: plan.extendedRetentionEvidenceIds,
      shortened: plan.shortenedRetentionEvidenceIds,
    },
    legalHoldEvidenceIds: plan.legalHoldEvidenceIds,
    approval: { approvedBy: plan.approvedBy ?? null, approvedAt: plan.approvedAt ?? null },
    execution: execution
      ? {
          status: execution.status,
          applied: execution.appliedEvidenceIds,
          skipped: execution.skippedEvidenceIds,
          failures: execution.failures,
        }
      : null,
    verification: verification
      ? {
          consistent: verification.consistent,
          migratedRecordCount: verification.migratedRecordCount,
          skippedRecordCount: verification.skippedRecordCount,
          findings: verification.findings,
        }
      : null,
  };
}
