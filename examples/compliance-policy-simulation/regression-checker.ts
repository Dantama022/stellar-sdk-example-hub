import { DecisionDifference, PolicyDecision, RegressionFinding } from './types';

/**
 * Checks for unexpected permission increases, unresolved evaluations, and safety regressions.
 */
export function runRegressionChecks(
  differences: readonly DecisionDifference[],
  proposedDecisions: readonly PolicyDecision[]
): readonly RegressionFinding[] {
  const findings: RegressionFinding[] = [];

  for (const diff of differences) {
    if (
      diff.impactCategory === 'NEWLY_PERMITTED' ||
      diff.impactCategory === 'APPROVAL_DECREASED' ||
      diff.impactCategory === 'MANUAL_REVIEW_REMOVED'
    ) {
      findings.push({
        scenarioId: diff.scenarioId,
        severity: 'CRITICAL',
        code: 'UNEXPECTED_PERMISSION_INCREASE',
        message: `Scenario ${diff.scenarioId} became less restrictive (${diff.baselineOutcome} -> ${diff.proposedOutcome}).`,
      });
    }
  }

  for (const dec of proposedDecisions) {
    if (dec.incomplete) {
      findings.push({
        scenarioId: dec.scenarioId,
        severity: 'WARNING',
        code: 'INCOMPLETE_EVALUATION',
        message: `Scenario ${dec.scenarioId} has incomplete data: ${dec.missingFields.join(', ')}.`,
      });
    }
  }

  return findings;
}
