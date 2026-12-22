import { EffectivenessEvaluationInput, EffectivenessResult, QAFindingRecord } from './types';

export function evaluateRemediationEffectiveness(
  input: EffectivenessEvaluationInput,
): EffectivenessResult {
  const reasons: string[] = [];
  const preCount = input.preRemediationFindings.length;
  const postCount = input.postRemediationFindings.length;

  const insufficientObservations = postCount < input.minObservationsRequired;
  if (insufficientObservations) {
    reasons.push(
      `Insufficient post-remediation observations: found ${postCount}, required ${input.minObservationsRequired}`,
    );
  }

  const recurrenceRate = preCount > 0 ? postCount / preCount : postCount > 0 ? 1 : 0;

  if (recurrenceRate > input.successCriteria.maxAllowableRecurrenceRate) {
    reasons.push(
      `Recurrence rate ${recurrenceRate} exceeds maximum allowable ${input.successCriteria.maxAllowableRecurrenceRate}`,
    );
  }

  if (input.successCriteria.zeroCriticalFindings) {
    const hasCritical = input.postRemediationFindings.some((f) => f.severity === 'critical');
    if (hasCritical) {
      reasons.push('Post-remediation findings include critical severity items');
    }
  }

  const isEffective = !insufficientObservations && reasons.length === 0;

  return {
    actionId: input.actionId,
    isEffective,
    recurrenceRate,
    preRemediationCount: preCount,
    postRemediationCount: postCount,
    observationCount: postCount,
    insufficientObservations,
    reasons,
  };
}
