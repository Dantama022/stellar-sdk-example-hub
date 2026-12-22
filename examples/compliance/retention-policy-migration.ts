/**
 * Dry-run retention policy migration planner (ISSUE-521).
 *
 * Builds an immutable, deterministic migration plan from an impact assessment.
 * Planning is fully separate from execution; nothing is applied and no evidence
 * is deleted here.
 */
import { EvidenceImpactAssessment, PolicyComparison } from './retention-policy-impact';
import { RetentionPolicy } from './types';

export type MigrationStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'executing'
  | 'executed'
  | 'partially_executed'
  | 'failed'
  | 'cancelled'
  | 'stale';

export type MigrationStepKind =
  | 'reassign_policy'
  | 'extend_retention'
  | 'shorten_retention'
  | 'flag_manual_review'
  | 'flag_legal_hold_exception';

export interface MigrationStep {
  stepId: string;
  evidenceId: string;
  stepKind: MigrationStepKind;
  targetPolicyRef: string;
  fromExpiration: string | null;
  toExpiration: string | null;
  detail: string;
}

export interface MigrationPlan {
  migrationId: string;
  createdAt: string;
  status: MigrationStatus;
  currentPolicyRef: string;
  proposedPolicyRef: string;
  currentRetentionDays: number;
  proposedRetentionDays: number;
  comparison: PolicyComparison;
  affectedRecords: number;
  steps: MigrationStep[];
  manualReviewEvidenceIds: string[];
  shortenedRetentionEvidenceIds: string[];
  extendedRetentionEvidenceIds: string[];
  legalHoldEvidenceIds: string[];
  approvedBy?: string;
  approvedAt?: string;
}

function ref(policy: RetentionPolicy): string {
  return `${policy.policyId}@${policy.policyVersion}`;
}

/**
 * Generates a deterministic dry-run migration plan. The plan lists every affected
 * evidence record grouped by impact, flags records requiring manual review and
 * records under active legal holds, and never deletes evidence.
 */
export function buildMigrationPlan(
  migrationId: string,
  createdAt: string,
  current: RetentionPolicy,
  proposed: RetentionPolicy,
  comparison: PolicyComparison,
  assessments: EvidenceImpactAssessment[],
): MigrationPlan {
  const targetRef = ref(proposed);

  const steps: MigrationStep[] = assessments
    .slice()
    .sort((a, b) => (a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0))
    .map((assessment, index) => {
      let stepKind: MigrationStepKind = 'reassign_policy';
      let detail = `Reassign evidence ${assessment.evidenceId} to ${targetRef}.`;
      if (assessment.affectedByActiveLegalHold) {
        stepKind = 'flag_legal_hold_exception';
        detail = `Evidence ${assessment.evidenceId} is under an active legal hold; preserve retention and never delete.`;
      } else if (assessment.impactKind === 'manual_review_required') {
        stepKind = 'flag_manual_review';
        detail = `Evidence ${assessment.evidenceId} requires manual review before migration.`;
      } else if (assessment.impactKind === 'retention_shortened') {
        stepKind = 'shorten_retention';
        detail = `Shorten retention for evidence ${assessment.evidenceId}: ${assessment.currentExpiration} -> ${assessment.proposedExpiration}.`;
      } else if (assessment.impactKind === 'retention_extended') {
        stepKind = 'extend_retention';
        detail = `Extend retention for evidence ${assessment.evidenceId}: ${assessment.currentExpiration} -> ${assessment.proposedExpiration}.`;
      }

      return {
        stepId: `${migrationId}-step-${String(index + 1).padStart(4, '0')}`,
        evidenceId: assessment.evidenceId,
        stepKind,
        targetPolicyRef: targetRef,
        fromExpiration: assessment.currentExpiration,
        toExpiration: assessment.proposedExpiration,
        detail,
      };
    });

  return {
    migrationId,
    createdAt,
    status: 'pending_approval',
    currentPolicyRef: ref(current),
    proposedPolicyRef: targetRef,
    currentRetentionDays: current.retentionDurationDays,
    proposedRetentionDays: proposed.retentionDurationDays,
    comparison,
    affectedRecords: assessments.length,
    steps,
    manualReviewEvidenceIds: assessments
      .filter(
        (a) => a.impactKind === 'manual_review_required' || a.noLongerEligibleForDeletion,
      )
      .map((a) => a.evidenceId),
    shortenedRetentionEvidenceIds: assessments
      .filter((a) => a.impactKind === 'retention_shortened')
      .map((a) => a.evidenceId),
    extendedRetentionEvidenceIds: assessments
      .filter((a) => a.impactKind === 'retention_extended')
      .map((a) => a.evidenceId),
    legalHoldEvidenceIds: assessments
      .filter((a) => a.affectedByActiveLegalHold)
      .map((a) => a.evidenceId),
  };
}
