import { evaluateScenarioAgainstPolicy } from './simulation-model';
import { PolicyConfiguration, PolicyDecision, ScenarioInput } from './types';

export interface BaselineEvaluationResult {
  readonly decisions: readonly PolicyDecision[];
  readonly incompleteCount: number;
}

/**
 * Evaluates all scenarios against the baseline policy configuration.
 */
export function evaluateBaselinePolicy(
  scenarios: readonly ScenarioInput[],
  baselinePolicy: PolicyConfiguration
): BaselineEvaluationResult {
  const decisions = scenarios.map((s) => evaluateScenarioAgainstPolicy(s, baselinePolicy));
  const incompleteCount = decisions.filter((d) => d.incomplete).length;
  return { decisions, incompleteCount };
}
