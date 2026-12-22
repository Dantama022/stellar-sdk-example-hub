import { DecisionDifference, DecisionOutcome, ImpactCategory, PolicyDecision } from './types';

function classifyImpact(
  baseline: DecisionOutcome,
  proposed: DecisionOutcome
): ImpactCategory {
  if (baseline === proposed) return 'NO_IMPACT';
  if (proposed === 'DENIED' && baseline !== 'DENIED') return 'NEWLY_DENIED';
  if (baseline === 'DENIED' && proposed === 'ALLOWED') return 'NEWLY_PERMITTED';
  if (proposed === 'INSUFFICIENT_INFORMATION') return 'NEWLY_UNRESOLVED';
  if (
    proposed === 'REQUIRES_ADDITIONAL_APPROVAL' &&
    baseline === 'ALLOWED'
  ) {
    return 'APPROVAL_INCREASED';
  }
  if (
    baseline === 'REQUIRES_ADDITIONAL_APPROVAL' &&
    proposed === 'ALLOWED'
  ) {
    return 'APPROVAL_DECREASED';
  }
  if (proposed === 'REQUIRES_MANUAL_REVIEW') return 'MANUAL_REVIEW_ADDED';
  if (baseline === 'REQUIRES_MANUAL_REVIEW') return 'MANUAL_REVIEW_REMOVED';
  return 'APPROVAL_INCREASED';
}

/**
 * Compares baseline and proposed decisions in O(N) using a Map keyed by scenarioId.
 */
export function compareDecisions(
  baselineDecisions: readonly PolicyDecision[],
  proposedDecisions: readonly PolicyDecision[]
): readonly DecisionDifference[] {
  const proposedMap = new Map<string, PolicyDecision>();
  for (const d of proposedDecisions) {
    proposedMap.set(d.scenarioId, d);
  }

  const differences: DecisionDifference[] = [];
  for (const base of baselineDecisions) {
    const prop = proposedMap.get(base.scenarioId);
    if (!prop) continue;

    const impactCategory = classifyImpact(base.outcome, prop.outcome);
    const affectedRuleIds = Array.from(
      new Set([...base.triggeredRuleIds, ...prop.triggeredRuleIds])
    );

    const reason =
      impactCategory === 'NO_IMPACT'
        ? `Outcome remained ${base.outcome}.`
        : `Outcome changed from ${base.outcome} to ${prop.outcome}. ${prop.explanations.join(' ')}`;

    differences.push({
      scenarioId: base.scenarioId,
      baselineOutcome: base.outcome,
      proposedOutcome: prop.outcome,
      impactCategory,
      affectedRuleIds,
      reason,
    });
  }

  return differences;
}
