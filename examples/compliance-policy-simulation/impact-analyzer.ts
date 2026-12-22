import { DecisionDifference, ImpactMetrics, ScenarioInput } from './types';

/**
 * Computes policy impact metrics in O(N) time.
 */
export function analyzeImpact(
  scenarios: readonly ScenarioInput[],
  differences: readonly DecisionDifference[]
): ImpactMetrics {
  const totalScenarios = scenarios.length;
  let historicalCount = 0;
  let syntheticCount = 0;
  for (const s of scenarios) {
    if (s.sourceType === 'HISTORICAL_SANITIZED') historicalCount++;
    else syntheticCount++;
  }

  let affectedCount = 0;
  let unchangedCount = 0;
  let newlyDeniedCount = 0;
  let newlyPermittedCount = 0;
  let approvalWorkloadDelta = 0;
  let denialRateDelta = 0;
  let manualReviewDelta = 0;
  let potentiallyWeakenedCount = 0;

  for (const diff of differences) {
    if (diff.impactCategory === 'NO_IMPACT') {
      unchangedCount++;
      continue;
    }
    affectedCount++;

    if (diff.impactCategory === 'NEWLY_DENIED') {
      newlyDeniedCount++;
      denialRateDelta++;
    } else if (diff.impactCategory === 'NEWLY_PERMITTED') {
      newlyPermittedCount++;
      denialRateDelta--;
      potentiallyWeakenedCount++;
    } else if (diff.impactCategory === 'APPROVAL_INCREASED') {
      approvalWorkloadDelta++;
    } else if (diff.impactCategory === 'APPROVAL_DECREASED') {
      approvalWorkloadDelta--;
      potentiallyWeakenedCount++;
    } else if (diff.impactCategory === 'MANUAL_REVIEW_ADDED') {
      manualReviewDelta++;
    } else if (diff.impactCategory === 'MANUAL_REVIEW_REMOVED') {
      manualReviewDelta--;
      potentiallyWeakenedCount++;
    }
  }

  const coverageWarning =
    totalScenarios < 5 || historicalCount === 0
      ? 'Insufficient or unrepresentative scenario coverage: add more historical sanitized scenarios.'
      : null;

  return {
    totalScenarios,
    historicalCount,
    syntheticCount,
    affectedCount,
    unchangedCount,
    newlyDeniedCount,
    newlyPermittedCount,
    approvalWorkloadDelta,
    denialRateDelta: totalScenarios > 0 ? denialRateDelta / totalScenarios : 0,
    manualReviewDelta,
    evidenceRequirementDelta: differences.filter((d) =>
      d.affectedRuleIds.includes('RULE-PROPOSED-EVIDENCE')
    ).length,
    potentiallyWeakenedCount,
    coverageWarning,
  };
}
