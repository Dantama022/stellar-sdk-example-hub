import { calculateMetrics } from './metrics-calculator';
import { Metrics, NormalizedEvent, WORKFLOW_STAGES } from './types';

export interface TimeSeriesPoint {
  startMs: number;
  endMs: number;
  workflows: number;
  succeeded: number;
  failed: number;
  pending: number;
  failureRate: number | null;
}

export interface DashboardSummary {
  generatedFromWindow: { fromMs: number; toMs: number; bucketMs: number };
  statusDistribution: { succeeded: number; failed: number; pending: number };
  stages: Array<{
    stage: string;
    available: boolean;
    count?: number;
    p50Ms?: number;
    p95Ms?: number;
    maxMs?: number;
  }>;
  errors: Array<{ category: string; count: number }>;
  series: TimeSeriesPoint[];
}

/** Plain data only: no rendering. A frontend can chart this directly. */
export function buildDashboardSummary(
  events: NormalizedEvent[],
  window: { fromMs: number; toMs: number },
  bucketMs: number,
): DashboardSummary {
  if (bucketMs <= 0 || window.toMs <= window.fromMs)
    throw new Error('Invalid window or bucket size');
  const whole: Metrics = calculateMetrics(events, window);
  const series: TimeSeriesPoint[] = [];
  for (let start = window.fromMs; start < window.toMs; start += bucketMs) {
    const end = Math.min(start + bucketMs, window.toMs);
    // Only timed events belong in a bucket; untimed ones can't be placed.
    const m = calculateMetrics(
      events.filter((e) => e.timeMs !== undefined),
      { fromMs: start, toMs: end },
    );
    series.push({
      startMs: start,
      endMs: end,
      workflows: m.totalWorkflows,
      succeeded: m.succeeded,
      failed: m.failed,
      pending: m.pending,
      failureRate: m.failureRate.available ? m.failureRate.value : null,
    });
  }
  return {
    generatedFromWindow: { ...window, bucketMs },
    statusDistribution: {
      succeeded: whole.succeeded,
      failed: whole.failed,
      pending: whole.pending,
    },
    stages: WORKFLOW_STAGES.map((stage) => {
      const s = whole.stageDurations[stage];
      return s.available
        ? { stage, available: true, count: s.count, p50Ms: s.p50Ms, p95Ms: s.p95Ms, maxMs: s.maxMs }
        : { stage, available: false };
    }),
    errors: Object.entries(whole.errorsByCategory).map(([category, count]) => ({
      category,
      count: count as number,
    })),
    series,
  };
}
