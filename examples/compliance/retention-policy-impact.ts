/**
 * Retention policy impact assessment (ISSUE-521).
 *
 * Compares current and proposed retention policies, then evaluates each affected
 * evidence record to calculate current vs proposed expiration dates and classify
 * the retention impact.
 */
import { EvidenceRecord, RetentionPolicy } from './types';

export interface PolicyDifference {
  field: string;
  currentValue: unknown;
  proposedValue: unknown;
  explanation: string;
}

export interface PolicyComparison {
  currentPolicyRef: string;
  proposedPolicyRef: string;
  differences: PolicyDifference[];
  changedCategories: string[];
  changedScopes: boolean;
  summary: string;
}

function ref(policy: RetentionPolicy): string {
  return `${policy.policyId}@${policy.policyVersion}`;
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 24 * 60 * 60 * 1000).toISOString();
}

export function calculateExpiration(collectedAt: string, policy: RetentionPolicy): string {
  return addDays(collectedAt, policy.retentionDurationDays);
}

/** Compares two policy versions and produces a structured difference summary. */
export function comparePolicies(
  current: RetentionPolicy,
  proposed: RetentionPolicy,
): PolicyComparison {
  const differences: PolicyDifference[] = [];

  if (current.retentionDurationDays !== proposed.retentionDurationDays) {
    differences.push({
      field: 'retentionDurationDays',
      currentValue: current.retentionDurationDays,
      proposedValue: proposed.retentionDurationDays,
      explanation: `Retention duration changes from ${current.retentionDurationDays} to ${proposed.retentionDurationDays} days.`,
    });
  }
  if (current.minRetentionDays !== proposed.minRetentionDays) {
    differences.push({
      field: 'minRetentionDays',
      currentValue: current.minRetentionDays,
      proposedValue: proposed.minRetentionDays,
      explanation: 'Minimum retention requirement changes.',
    });
  }
  if (current.maxRetentionDays !== proposed.maxRetentionDays) {
    differences.push({
      field: 'maxRetentionDays',
      currentValue: current.maxRetentionDays,
      proposedValue: proposed.maxRetentionDays,
      explanation: 'Maximum retention requirement changes.',
    });
  }
  if (current.deletionEligibility !== proposed.deletionEligibility) {
    differences.push({
      field: 'deletionEligibility',
      currentValue: current.deletionEligibility,
      proposedValue: proposed.deletionEligibility,
      explanation: 'Deletion eligibility rules change.',
    });
  }
  if (current.legalHoldInteraction !== proposed.legalHoldInteraction) {
    differences.push({
      field: 'legalHoldInteraction',
      currentValue: current.legalHoldInteraction,
      proposedValue: proposed.legalHoldInteraction,
      explanation: 'Legal hold interaction rules change.',
    });
  }
  if (current.effectiveFrom !== proposed.effectiveFrom) {
    differences.push({
      field: 'effectiveFrom',
      currentValue: current.effectiveFrom,
      proposedValue: proposed.effectiveFrom,
      explanation: 'Policy effective dates change.',
    });
  }

  const currentCategories = new Set(current.scope.evidenceCategories);
  const changedCategories = proposed.scope.evidenceCategories.filter(
    (c) => !currentCategories.has(c),
  );
  const scopeChanged =
    changedCategories.length > 0 ||
    currentCategories.size !== proposed.scope.evidenceCategories.length ||
    (current.scope.networks ?? []).join('|') !== (proposed.scope.networks ?? []).join('|');
  if (scopeChanged) {
    differences.push({
      field: 'scope',
      currentValue: current.scope.evidenceCategories,
      proposedValue: proposed.scope.evidenceCategories,
      explanation: 'Policy scope changes; different evidence populations may be covered.',
    });
  }

  return {
    currentPolicyRef: ref(current),
    proposedPolicyRef: ref(proposed),
    differences,
    changedCategories,
    changedScopes: scopeChanged,
    summary:
      differences.length === 0
        ? `Proposed policy ${ref(proposed)} matches current policy ${ref(current)}.`
        : `${differences.length} differences between ${ref(current)} and ${ref(proposed)}.`,
  };
}

export type RetentionImpactKind =
  | 'retention_extended'
  | 'retention_shortened'
  | 'unchanged'
  | 'manual_review_required';

export interface EvidenceImpactAssessment {
  evidenceId: string;
  assignedPolicyRef: string | null;
  currentExpiration: string | null;
  proposedExpiration: string | null;
  impactKind: RetentionImpactKind;
  newlyEligibleForDeletion: boolean;
  noLongerEligibleForDeletion: boolean;
  affectedByActiveLegalHold: boolean;
  explanation: string;
}

/**
 * Assesses the impact of a proposed policy on every evidence record whose
 * category falls inside the proposed or current policy scope.
 */
export function assessEvidenceImpact(
  evidenceRecords: EvidenceRecord[],
  current: RetentionPolicy,
  proposed: RetentionPolicy,
): EvidenceImpactAssessment[] {
  const relevantCategories = new Set([
    ...current.scope.evidenceCategories,
    ...proposed.scope.evidenceCategories,
  ]);

  return evidenceRecords
    .filter((record) => relevantCategories.has(record.category))
    .map((record) => {
      const assignedRef =
        record.assignedPolicyId && record.assignedPolicyVersion
          ? `${record.assignedPolicyId}@${record.assignedPolicyVersion}`
          : null;
      const currentExpiration = calculateExpiration(record.collectedAt, current);
      const proposedExpiration = calculateExpiration(record.collectedAt, proposed);
      const impactKind: RetentionImpactKind =
        proposed.retentionDurationDays > current.retentionDurationDays
          ? 'retention_extended'
          : proposed.retentionDurationDays < current.retentionDurationDays
            ? 'retention_shortened'
            : 'unchanged';

      const nowEligible = proposed.deletionEligibility === 'deletion_allowed';
      const wasEligible = current.deletionEligibility === 'deletion_allowed';
      const hasActiveHold = record.legalHolds.some((h) => h.active);

      const explanation =
        impactKind === 'unchanged'
          ? `Retention duration is unchanged for evidence ${record.evidenceId}.`
          : `Retention ${impactKind === 'retention_extended' ? 'extends' : 'shortens'} expiration from ${currentExpiration} to ${proposedExpiration} for evidence ${record.evidenceId}.`;

      return {
        evidenceId: record.evidenceId,
        assignedPolicyRef: assignedRef,
        currentExpiration,
        proposedExpiration,
        impactKind:
          hasActiveHold && impactKind === 'retention_shortened'
            ? 'manual_review_required'
            : impactKind,
        newlyEligibleForDeletion: nowEligible && !wasEligible && !hasActiveHold,
        noLongerEligibleForDeletion: !nowEligible && wasEligible,
        affectedByActiveLegalHold: hasActiveHold,
        explanation,
      };
    });
}
