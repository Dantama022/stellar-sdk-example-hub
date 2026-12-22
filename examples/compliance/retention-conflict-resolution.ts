/**
 * Deterministic retention conflict resolution (ISSUE-520).
 *
 * Every applicable policy is preserved in the outcome; resolution only selects a
 * governing retention requirement according to explicitly configured rules. The
 * longest-retention rule must be configured explicitly, it is never assumed to be
 * universally correct. Active legal holds always outrank ordinary deletion rules.
 */
import { RetentionConflict } from './retention-policy-conflicts';
import { PolicyMatch } from './retention-policy-matching';
import { EvidenceRecord, RetentionPolicy } from './types';

export type ResolutionRule =
  | 'highest_policy_priority'
  | 'longest_retention_wins'
  | 'shortest_retention_wins'
  | 'manual_review_required';

export interface ResolutionRuleSet {
  /** Ordered resolution rules; the first rule that resolves the conflict wins. */
  rules: ResolutionRule[];
  fallback: 'manual_review_required';
}

export interface RetentionResolution {
  evidenceId: string;
  governingPolicy: RetentionPolicy | null;
  retentionDays: number | null;
  deletionPermitted: boolean;
  appliedRule: ResolutionRule | null;
  explanation: string;
  allApplicablePolicyRefs: string[];
  unresolvedConflictKinds: string[];
  resolutionTimestamp: string;
}

export const DEFAULT_RESOLUTION_RULES: ResolutionRuleSet = {
  rules: ['highest_policy_priority', 'longest_retention_wins'],
  fallback: 'manual_review_required',
};

function ref(policy: RetentionPolicy): string {
  return `${policy.policyId}@${policy.policyVersion}`;
}

function pickGoverningPolicy(matches: PolicyMatch[]): PolicyMatch | null {
  let best: PolicyMatch | null = null;
  for (const match of matches) {
    if (!best || match.policy.priority > best.policy.priority) {
      best = match;
    }
  }
  return best;
}

/**
 * Resolves the retention requirements for one evidence record. Conflicts marked
 * unresolved (for example contradictory bounds or deletion eligibility) force
 * manual review instead of picking a winner.
 */
export function resolveRetentionRequirements(
  evidence: EvidenceRecord,
  matches: PolicyMatch[],
  conflicts: RetentionConflict[],
  ruleSet: ResolutionRuleSet = DEFAULT_RESOLUTION_RULES,
  resolutionTimestamp: string,
): RetentionResolution {
  const allRefs = matches.map((m) => ref(m.policy));
  const unresolved = conflicts.filter((c) => c.unresolved);

  const hasActiveHold = evidence.legalHolds.some((h) => h.active);
  if (matches.length === 0) {
    return {
      evidenceId: evidence.evidenceId,
      governingPolicy: null,
      retentionDays: null,
      deletionPermitted: false,
      appliedRule: 'manual_review_required',
      explanation: `No applicable retention policy matched evidence ${evidence.evidenceId}; manual review required.`,
      allApplicablePolicyRefs: [],
      unresolvedConflictKinds: [],
      resolutionTimestamp,
    };
  }

  if (unresolved.length > 0) {
    return {
      evidenceId: evidence.evidenceId,
      governingPolicy: null,
      retentionDays: null,
      deletionPermitted: false,
      appliedRule: 'manual_review_required',
      explanation:
        `Unresolved conflicts (${unresolved.map((c) => c.conflictKind).join(', ')}) ` +
        `require manual review; no policy was discarded. Applicable policies: ${allRefs.join(', ')}.`,
      allApplicablePolicyRefs: allRefs,
      unresolvedConflictKinds: unresolved.map((c) => c.conflictKind),
      resolutionTimestamp,
    };
  }

  let governing: PolicyMatch | null = null;
  let appliedRule: ResolutionRule | null = null;

  for (const rule of ruleSet.rules) {
    if (rule === 'highest_policy_priority') {
      const candidate = pickGoverningPolicy(matches);
      if (candidate) {
        governing = candidate;
        appliedRule = rule;
        break;
      }
    } else if (rule === 'longest_retention_wins' || rule === 'shortest_retention_wins') {
      const descending = rule === 'longest_retention_wins';
      governing = [...matches].sort((x, y) =>
        descending
          ? y.policy.retentionDurationDays - x.policy.retentionDurationDays
          : x.policy.retentionDurationDays - y.policy.retentionDurationDays,
      )[0];
      appliedRule = rule;
      break;
    } else if (rule === 'manual_review_required') {
      governing = null;
      appliedRule = rule;
      break;
    }
  }

  if (!governing || appliedRule === 'manual_review_required') {
    return {
      evidenceId: evidence.evidenceId,
      governingPolicy: null,
      retentionDays: null,
      deletionPermitted: false,
      appliedRule: 'manual_review_required',
      explanation:
        `Resolution rules did not produce a governing policy for evidence ${evidence.evidenceId}; ` +
        `all applicable policies preserved: ${allRefs.join(', ')}.`,
      allApplicablePolicyRefs: allRefs,
      unresolvedConflictKinds: [],
      resolutionTimestamp,
    };
  }

  const policies = matches.map((m) => m.policy);
  const anyProhibitDeletion = policies.some((p) => p.deletionEligibility === 'deletion_prohibited');
  const anyRequireReview = policies.some((p) => p.deletionEligibility === 'deletion_requires_review');
  const deletionPermitted = !hasActiveHold && !anyProhibitDeletion && !anyRequireReview;

  return {
    evidenceId: evidence.evidenceId,
    governingPolicy: governing.policy,
    retentionDays: governing.policy.retentionDurationDays,
    deletionPermitted,
    appliedRule,
    explanation:
      `Policy ${ref(governing.policy)} governs retention for evidence ${evidence.evidenceId} ` +
      `via rule '${appliedRule}'. All applicable policies were preserved: ${allRefs.join(', ')}.` +
      (hasActiveHold ? ' An active legal hold prohibits deletion regardless of policy outcome.' : ''),
    allApplicablePolicyRefs: allRefs,
    unresolvedConflictKinds: [],
    resolutionTimestamp,
  };
}
