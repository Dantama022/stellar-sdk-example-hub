/**
 * Retention policy conflict detection (ISSUE-520).
 *
 * Classifies pairwise conflicts between policies that apply to the same evidence
 * record: differing durations, min/max violations, scope overlap, deletion
 * eligibility clashes, and legal holds overriding ordinary deletion rules.
 */
import { PolicyMatch } from './retention-policy-matching';
import { EvidenceRecord, RetentionPolicy } from './types';

export type ConflictKind =
  | 'retention_duration_mismatch'
  | 'retention_bounds_violation'
  | 'scope_overlap'
  | 'policy_version_conflict'
  | 'deletion_eligibility_conflict'
  | 'effective_date_conflict'
  | 'legal_hold_deletion_conflict';

export interface RetentionConflict {
  conflictKind: ConflictKind;
  evidenceId: string;
  policyRefs: string[];
  explanation: string;
  unresolved: boolean;
}

function ref(policy: RetentionPolicy): string {
  return `${policy.policyId}@${policy.policyVersion}`;
}

export function detectLegalHoldConflicts(
  evidence: EvidenceRecord,
  matches: PolicyMatch[],
): RetentionConflict[] {
  const conflicts: RetentionConflict[] = [];
  const hasActiveHold = evidence.legalHolds.some((hold) => hold.active);
  if (!hasActiveHold) {
    return conflicts;
  }

  for (const { policy } of matches) {
    if (policy.deletionEligibility === 'deletion_allowed') {
      conflicts.push({
        conflictKind: 'legal_hold_deletion_conflict',
        evidenceId: evidence.evidenceId,
        policyRefs: [ref(policy)],
        explanation:
          `Policy ${ref(policy)} permits deletion after expiration, but evidence ` +
          `${evidence.evidenceId} has an active legal hold (${evidence.legalHolds
            .filter((h) => h.active)
            .map((h) => h.holdId)
            .join(', ')}); deletion is prohibited until the hold is lifted.`,
        unresolved: false,
      });
    }
  }
  return conflicts;
}

/**
 * Detects conflicts between every pair of applicable policies for one evidence
 * record. Each conflict carries a human-readable explanation and the policy
 * references involved.
 */
export function detectPolicyConflicts(
  evidence: EvidenceRecord,
  matches: PolicyMatch[],
): RetentionConflict[] {
  const conflicts: RetentionConflict[] = detectLegalHoldConflicts(evidence, matches);
  const policies = matches.map((m) => m.policy);

  for (let i = 0; i < policies.length; i += 1) {
    for (let j = i + 1; j < policies.length; j += 1) {
      const a = policies[i];
      const b = policies[j];
      const pairRefs = [ref(a), ref(b)];

      if (a.policyId === b.policyId && a.policyVersion !== b.policyVersion) {
        conflicts.push({
          conflictKind: 'policy_version_conflict',
          evidenceId: evidence.evidenceId,
          policyRefs: pairRefs,
          explanation: `Two versions of policy '${a.policyId}' (${a.policyVersion} and ${b.policyVersion}) both apply to evidence ${evidence.evidenceId}.`,
          unresolved: true,
        });
        continue;
      }

      if (a.retentionDurationDays !== b.retentionDurationDays) {
        conflicts.push({
          conflictKind: 'retention_duration_mismatch',
          evidenceId: evidence.evidenceId,
          policyRefs: pairRefs,
          explanation: `Policies require different retention durations (${a.retentionDurationDays} vs ${b.retentionDurationDays} days) for evidence ${evidence.evidenceId}.`,
          unresolved: false,
        });
      }

      for (const [p, other] of [
        [a, b],
        [b, a],
      ] as Array<[RetentionPolicy, RetentionPolicy]>) {
        if (
          p.minRetentionDays !== undefined &&
          other.maxRetentionDays !== undefined &&
          p.minRetentionDays > other.maxRetentionDays
        ) {
          conflicts.push({
            conflictKind: 'retention_bounds_violation',
            evidenceId: evidence.evidenceId,
            policyRefs: pairRefs,
            explanation: `Minimum retention of ${ref(p)} (${p.minRetentionDays} days) exceeds maximum retention of ${ref(other)} (${other.maxRetentionDays} days).`,
            unresolved: true,
          });
        }
      }

      if (a.deletionEligibility !== b.deletionEligibility) {
        conflicts.push({
          conflictKind: 'deletion_eligibility_conflict',
          evidenceId: evidence.evidenceId,
          policyRefs: pairRefs,
          explanation: `Deletion eligibility differs: ${a.deletionEligibility} (${ref(a)}) vs ${b.deletionEligibility} (${ref(b)}).`,
          unresolved: true,
        });
      }

      if (a.effectiveFrom !== b.effectiveFrom) {
        conflicts.push({
          conflictKind: 'effective_date_conflict',
          evidenceId: evidence.evidenceId,
          policyRefs: pairRefs,
          explanation: `Applicable policies have conflicting effective dates (${a.effectiveFrom} vs ${b.effectiveFrom}).`,
          unresolved: false,
        });
      }

      const scopeOverlap =
        a.scope.evidenceCategories.filter((c) => b.scope.evidenceCategories.includes(c)).length > 0;
      if (scopeOverlap) {
        conflicts.push({
          conflictKind: 'scope_overlap',
          evidenceId: evidence.evidenceId,
          policyRefs: pairRefs,
          explanation: `Policies overlap on evidence categories: ${a.scope.evidenceCategories
            .filter((c) => b.scope.evidenceCategories.includes(c))
            .join(', ')}.`,
          unresolved: false,
        });
      }
    }
  }

  return conflicts;
}
