import {
  PolicyChangeAcknowledgement,
  RolloutMetricCondition,
  RolloutMetricName,
  RolloutMetricOperator,
  RolloutPromotionCriteria,
  RolloutStatus,
  RolloutStageDefinition,
} from './types';

export function defaultPromotionCriteria(): RolloutPromotionCriteria {
  return {
    minimumSampleSize: 50,
    baselineMinimumSampleSize: 50,
    observationWindowMs: 60_000,
    thresholds: [],
    requireBaselineComparison: false,
    requireVersionComparison: false,
  };
}

export function defaultStageDefinition(
  name: string,
  allocationPercentage: number,
): RolloutStageDefinition {
  return {
    name,
    allocationPercentage,
    promotionCriteria: defaultPromotionCriteria(),
    pauseConditions: [],
    rollbackConditions: [],
    autoPromote: true,
    allowManualPromotion: true,
  };
}

export function isPromotionOperator(value: string): value is RolloutMetricOperator {
  return ['gt', 'gte', 'lt', 'lte'].includes(value);
}

export function defaultRolloutMetricCondition(
  metric: RolloutMetricName,
  operator: RolloutMetricOperator,
  threshold: number,
): RolloutMetricCondition {
  return {
    id: `${metric}-${operator}-${threshold}`,
    metric,
    operator,
    threshold,
    description: undefined,
  };
}

export function evaluateRolloutMetricCondition(
  condition: RolloutMetricCondition,
  actual: number | null,
): boolean {
  if (actual === null) {
    return false;
  }
  switch (condition.operator) {
    case 'gt':
      return actual > condition.threshold;
    case 'gte':
      return actual >= condition.threshold;
    case 'lt':
      return actual < condition.threshold;
    case 'lte':
      return actual <= condition.threshold;
  }
}

export function evaluateRolloutThreshold(
  threshold: RolloutMetricCondition,
  actual: number | null,
): boolean {
  return evaluateRolloutMetricCondition(threshold, actual);
}

export function evaluateAllConditions(
  conditions: RolloutMetricCondition[],
  actuals: Record<RolloutMetricName, number | null>,
): RolloutMetricCondition[] {
  return conditions.filter((condition) => {
    const actual = actuals[condition.metric];
    return evaluateRolloutMetricCondition(condition, actual);
  });
}
