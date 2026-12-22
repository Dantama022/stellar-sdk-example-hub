import { calculateMetrics, groupByWorkflow } from './metrics-calculator';
import { ErrorCategory, Metrics, NormalizedEvent, WORKFLOW_STAGES, WorkflowStage } from './types';

export interface PerformanceThresholds {
  /** p95 duration limits per stage, ms. */
  stageP95Ms: Partial<Record<WorkflowStage, number>>;
  /** Flag when failure rate rises by at least this many percentage points vs the previous window. */
  failureRateIncreasePoints: number;
  /** A category is "recurring" at or above this count. */
  recurringErrorCount: number;
  /** A workflow is flagged at or above this many retries+recoveries. */
  repeatedRecoveryCount: number;
}

export const DEFAULT_THRESHOLDS: PerformanceThresholds = {
  stageP95Ms: {
    preparation: 2_000,
    validation: 2_000,
    simulation: 5_000,
    approval: 3_600_000,
    signing: 60_000,
    submission: 10_000,
    confirmation: 30_000,
  },
  failureRateIncreasePoints: 10,
  recurringErrorCount: 3,
  repeatedRecoveryCount: 2,
};

export interface Finding {
  kind: 'slow_stage' | 'failure_rate_increase' | 'recurring_error' | 'repeated_recovery';
  subject: string;
  detail: string;
}

export function analyzePerformance(
  events: NormalizedEvent[],
  window: { fromMs: number; toMs: number },
  thresholds: PerformanceThresholds = DEFAULT_THRESHOLDS,
): { current: Metrics; previous: Metrics; findings: Finding[] } {
  const span = window.toMs - window.fromMs;
  const current = calculateMetrics(events, window);
  const previous = calculateMetrics(events, { fromMs: window.fromMs - span, toMs: window.fromMs });
  const findings: Finding[] = [];

  for (const stage of WORKFLOW_STAGES) {
    const limit = thresholds.stageP95Ms[stage];
    const s = current.stageDurations[stage];
    if (limit !== undefined && s.available && s.p95Ms > limit) {
      findings.push({
        kind: 'slow_stage',
        subject: stage,
        detail: `p95 ${Math.round(s.p95Ms)}ms exceeds ${limit}ms (n=${s.count})`,
      });
    }
  }

  if (current.failureRate.available && previous.failureRate.available) {
    const delta = (current.failureRate.value - previous.failureRate.value) * 100;
    if (delta >= thresholds.failureRateIncreasePoints) {
      findings.push({
        kind: 'failure_rate_increase',
        subject: 'all',
        detail: `failure rate rose ${delta.toFixed(1)} points (${(previous.failureRate.value * 100).toFixed(1)}% → ${(current.failureRate.value * 100).toFixed(1)}%)`,
      });
    }
  } else if (current.failureRate.available && !previous.failureRate.available) {
    findings.push({
      kind: 'failure_rate_increase',
      subject: 'all',
      detail: 'no previous-window data; trend cannot be assessed',
    });
  }

  for (const [category, count] of Object.entries(current.errorsByCategory) as [
    ErrorCategory,
    number,
  ][]) {
    if (count >= thresholds.recurringErrorCount) {
      findings.push({
        kind: 'recurring_error',
        subject: category,
        detail: `${count} failures in window`,
      });
    }
  }

  const inWindow = events.filter(
    (e) => e.timeMs === undefined || (e.timeMs >= window.fromMs && e.timeMs < window.toMs),
  );
  for (const [id, evs] of groupByWorkflow(inWindow)) {
    const n = evs.filter((e) => e.status === 'retry' || e.status === 'recovered').length;
    if (n >= thresholds.repeatedRecoveryCount)
      findings.push({
        kind: 'repeated_recovery',
        subject: id,
        detail: `${n} retry/recovery events`,
      });
  }
  return { current, previous, findings };
}
