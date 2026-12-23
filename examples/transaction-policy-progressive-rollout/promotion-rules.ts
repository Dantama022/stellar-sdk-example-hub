import {
  RolloutConditionOperator,
  RolloutMetricCondition,
  RolloutMetricName,
  RolloutPromotionCriteria,
  RolloutStatus,
} from './types';
import { PolicyMetricsSnapshot } from './metrics-collector';

export function evaluatePromotionCriteria(
  criteria: RolloutPromotionCriteria,
  canaryMetrics: PolicyMetricsSnapshot,
  baselineMetrics: PolicyMetricsSnapshot,
  canaryVersion: string,
  baselineVersion: string,
): RolloutStageDecision {
  // Check minimum sample sizes
  if (canaryMetrics.sampleSize < criteria.minimumSampleSize) {
    return {
      decision: 'not_ready',
      eligibleForPromotion: false,
      canarySufficientSample: false,
      baselineSufficientSample: criteria.baselineMinimumSampleSize <= 0 || baselineMetrics.sampleSize >= criteria.baselineMinimumSampleSize,
      missingMetrics: [],
      promotionChecks: [],
      pauseTriggers: [],
      rollbackTriggers: [],
      reasons: [`Canary sample size (${canaryMetrics.sampleSize}) below minimum (${criteria.minimumSampleSize})`],
    };
  }

  if (criteria.baselineMinimumSampleSize > 0 && baselineMetrics.sampleSize < criteria.baselineMinimumSampleSize) {
    return {
      decision: 'not_ready',
      eligibleForPromotion: false,
      canarySufficientSample: canaryMetrics.sampleSize >= criteria.minimumSampleSize,
      baselineSufficientSample: false,
      missingMetrics: [],
      promotionChecks: [],
      pauseTriggers: [],
      rollbackTriggers: [],
      reasons: [`Baseline sample size (${baselineMetrics.sampleSize}) below minimum (${criteria.baselineMinimumSampleSize})`],
    };
  }

  // Evaluate thresholds
  const thresholdResults: RolloutThresholdEvaluation[] = [];

  // Build actual metrics map
  const actuals: Record<RolloutMetricName, number | null> = {
    approvalRate: canaryMetrics.approvalRate,
    rejectionRate: canaryMetrics.rejectionRate,
    manualReviewRate: canaryMetrics.manualReviewRate,
    indeterminateRate: canaryMetrics.indeterminateRate,
    evaluationFailureRate: canaryMetrics.evaluationFailureRate,
    averageLatencyMs: canaryMetrics.averageLatencyMs,
    p95LatencyMs: canaryMetrics.p95LatencyMs,
  };

  for (const threshold of criteria.thresholds) {
    const satisfied = evaluateRolloutThreshold(threshold, actuals[threshold.metric]);
    thresholdResults.push({
      metric: threshold.metric,
      min: threshold.threshold,
      max: threshold.threshold,
      actual: actuals[threshold.metric],
      satisfied,
      reason: satisfied ? '' : `${threshold.metric} ${threshold.operator} ${threshold.threshold} not met (actual: ${actuals[threshold.metric] ?? 'N/A'})`,
    });
  }

  // Check pause conditions first (any pause condition prevents promotion)
  // We'll evaluate pause logic separately, but if thresholds are violated, we may need to pause

  // Check all thresholds are satisfied
  const allThresholdsSatisfied = thresholdResults.every((t) => t.satisfied);

  if (!allThresholdsSatisfied) {
    return {
      decision: 'pause',
      eligibleForPromotion: false,
      canarySufficientSample: canaryMetrics.sampleSize >= criteria.minimumSampleSize,
      baselineSufficientSample: criteria.baselineMinimumSampleSize <= 0 || baselineMetrics.sampleSize >= criteria.baselineMinimumSampleSize,
      missingMetrics: thresholdResults
        .filter((t) => !t.satisfied)
        .map((t) => t.metric),
      promotionChecks: thresholdResults,
      pauseTriggers: [],
      rollbackTriggers: [],
      reasons: thresholdResults
        .filter((t) => !t.satisfied)
        .map((t) => t.reason),
    };
  }

  // Check version comparison if required
  if (criteria.requireVersionComparison) {
    // Can't fully compare without regression test runner, but flag
    return {
      decision: 'not_ready',
      eligibleForPromotion: false,
      canarySufficientSample: canaryMetrics.sampleSize >= criteria.minimumSampleSize,
      baselineSufficientSample: criteria.baselineMinimumSampleSize <= 0 || baselineMetrics.sampleSize >= criteria.baselineMinimumSampleSize,
      missingMetrics: [],
      promotionChecks: thresholdResults,
      pauseTriggers: [],
      rollbackTriggers: [],
      reasons: ['Version comparison required but cannot be evaluated automatically'],
    };
  }

  // All checks passed
  return {
    decision: 'promote',
    eligibleForPromotion: true,
    canarySufficientSample: canaryMetrics.sampleSize >= criteria.minimumSampleSize,
    baselineSufficientSample: criteria.baselineMinimumSampleSize <= 0 || baselineMetrics.sampleSize >= criteria.baselineMinimumSampleSize,
    missingMetrics: [],
    promotionChecks: thresholdResults,
    pauseTriggers: [],
    rollbackTriggers: [],
    reasons: ['All promotion criteria satisfied'],
  };
}

export function evaluatePauseConditions(
  conditions: RolloutMetricCondition[],
  canaryMetrics: PolicyMetricsSnapshot,
  baselineMetrics: PolicyMetricsSnapshot,
): {
  triggers: RolloutMetricCondition[];
  eligibleForResume: boolean;
} {
  const actuals: Record<RolloutMetricName, number | null> = {
    approvalRate: canaryMetrics.approvalRate,
    rejectionRate: canaryMetrics.rejectionRate,
    manualReviewRate: canaryMetrics.manualReviewRate,
    indeterminateRate: canaryMetrics.indeterminateRate,
    evaluationFailureRate: canaryMetrics.evaluationFailureRate,
    averageLatencyMs: canaryMetrics.averageLatencyMs,
    p95LatencyMs: canaryMetrics.p95LatencyMs,
  };

  const triggers: RolloutMetricCondition[] = [];

  for (const condition of conditions) {
    const matched = evaluateRolloutMetricCondition(condition, actuals[condition.metric]);
    if (matched) {
      triggers.push(condition);
    }
  }

  const eligibleForResume = triggers.length === 0;

  return { triggers, eligibleForResume };
}

export function evaluateRollbackConditions(
  conditions: RolloutMetricCondition[],
  canaryMetrics: PolicyMetricsSnapshot,
  baselineMetrics: PolicyMetricsSnapshot,
): {
  triggers: RolloutMetricCondition[];
  shouldRollback: boolean;
} {
  const actuals: Record<RolloutMetricName, number | null> = {
    approvalRate: canaryMetrics.approvalRate,
    rejectionRate: canaryMetrics.rejectionRate,
    manualReviewRate: canaryMetrics.manualReviewRate,
    indeterminateRate: canaryMetrics.indeterminateRate,
    evaluationFailureRate: canaryMetrics.evaluationFailureRate,
    averageLatencyMs: canaryMetrics.averageLatencyMs,
    p95LatencyMs: canaryMetrics.p95LatencyMs,
  };

  const triggers: RolloutMetricCondition[] = [];

  for (const condition of conditions) {
    const matched = evaluateRolloutMetricCondition(condition, actuals[condition.metric]);
    if (matched) {
      triggers.push(condition);
    }
  }

  const shouldRollback = triggers.length > 0;

  return { triggers, shouldRollback };
}

export function computeMetricComparison(
  baselineMetrics: PolicyMetricsSnapshot,
  canaryMetrics: PolicyMetricsSnapshot,
): RolloutMetricComparison {
  const deltas: Record<RolloutMetricName, number | null> = {
    approvalRate: canaryMetrics.approvalRate ?? null,
    rejectionRate: canaryMetrics.rejectionRate ?? null,
    manualReviewRate: canaryMetrics.manualReviewRate ?? null,
    indeterminateRate: canaryMetrics.indeterminateRate ?? null,
    evaluationFailureRate: canaryMetrics.evaluationFailureRate ?? null,
    averageLatencyMs: canaryMetrics.averageLatencyMs ?? null,
    p95LatencyMs: canaryMetrics.p95LatencyMs ?? null,
  };

  const reasons: string[] = [];

  if (baselineMetrics.approvalRate !== null && canaryMetrics.approvalRate !== null) {
    const delta = canaryMetrics.approvalRate - baselineMetrics.approvalRate;
    if (Math.abs(delta) > 0.1) {
      reasons.push(`Approval rate changed by ${(delta * 100).toFixed(1)}%`);
    }
  }

  if (baselineMetrics.rejectionRate !== null && canaryMetrics.rejectionRate !== null) {
    const delta = canaryMetrics.rejectionRate - baselineMetrics.rejectionRate;
    if (Math.abs(delta) > 0.1) {
      reasons.push(`Rejection rate changed by ${(delta * 100).toFixed(1)}%`);
    }
  }

  if (baselineMetrics.manualReviewRate !== null && canaryMetrics.manualReviewRate !== null) {
    const delta = canaryMetrics.manualReviewRate - baselineMetrics.manualReviewRate;
    if (Math.abs(delta) > 0.1) {
      reasons.push(`Manual review rate changed by ${(delta * 100).toFixed(1)}%`);
    }
  }

  return {
    policyId: canaryMetrics.policyId,
    baselineVersion: baselineMetrics.policyVersion,
    canaryVersion: canaryMetrics.policyVersion,
    windowStart: baselineMetrics.windowStart,
    windowEnd: baselineMetrics.windowEnd,
    comparable: baselineMetrics.sampleSize > 0 && canaryMetrics.sampleSize > 0,
    baselineSufficientSample: baselineMetrics.sampleSize >= 1,
    canarySufficientSample: canaryMetrics.sampleSize >= 1,
    deltas,
    reasons,
  };
}
