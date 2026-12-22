import {
  DurationStats,
  ErrorCategory,
  Maybe,
  Metrics,
  NormalizedEvent,
  WORKFLOW_STAGES,
  WorkflowStage,
  WorkflowStatus,
} from './types';

export function percentile(sorted: number[], p: number): number {
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function summarize(values: number[]): Maybe<DurationStats> {
  if (values.length === 0)
    return { available: false, reason: 'no complete stage durations in this window' };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    available: true,
    count: sorted.length,
    meanMs: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: sorted[sorted.length - 1],
  };
}

export function groupByWorkflow(events: NormalizedEvent[]): Map<string, NormalizedEvent[]> {
  const map = new Map<string, NormalizedEvent[]>();
  for (const e of events)
    (map.get(e.workflowId) ?? map.set(e.workflowId, []).get(e.workflowId)!).push(e);
  return map;
}

/** succeeded: confirmation completed; failed: latest timed event is a failure; else pending. */
export function workflowStatus(events: NormalizedEvent[]): WorkflowStatus {
  if (events.some((e) => e.stage === 'confirmation' && e.status === 'completed'))
    return 'succeeded';
  const timed = events
    .filter((e) => e.timeMs !== undefined)
    .sort((a, b) => (a.timeMs as number) - (b.timeMs as number));
  const last = timed[timed.length - 1];
  if (last && last.status === 'failed') return 'failed';
  if (!last && events.some((e) => e.status === 'failed')) return 'failed';
  return 'pending';
}

/** Duration of one stage within one workflow, or undefined if either end is missing. */
export function stageDuration(events: NormalizedEvent[], stage: WorkflowStage): number | undefined {
  const start = events.find(
    (e) => e.stage === stage && e.status === 'started' && e.timeMs !== undefined,
  );
  const end = events.find(
    (e) => e.stage === stage && e.status === 'completed' && e.timeMs !== undefined,
  );
  if (!start || !end) return undefined;
  const d = (end.timeMs as number) - (start.timeMs as number);
  return d >= 0 ? d : undefined; // negative = clock problem; excluded, counted as incomplete
}

export function calculateMetrics(
  all: NormalizedEvent[],
  window: { fromMs?: number; toMs?: number } = {},
): Metrics {
  const inWindow = all.filter(
    (e) =>
      e.timeMs === undefined ||
      ((window.fromMs === undefined || e.timeMs >= window.fromMs) &&
        (window.toMs === undefined || e.timeMs < window.toMs)),
  );
  const byWorkflow = groupByWorkflow(inWindow);

  let succeeded = 0,
    failed = 0,
    pending = 0,
    incomplete = 0,
    repeated = 0;
  const perStage = Object.fromEntries(WORKFLOW_STAGES.map((s) => [s, [] as number[]])) as Record<
    WorkflowStage,
    number[]
  >;
  const confirmDelays: number[] = [];

  for (const events of byWorkflow.values()) {
    const status = workflowStatus(events);
    if (status === 'succeeded') succeeded++;
    else if (status === 'failed') failed++;
    else pending++;
    for (const stage of WORKFLOW_STAGES) {
      const hasStart = events.some((e) => e.stage === stage && e.status === 'started');
      const hasEnd = events.some((e) => e.stage === stage && e.status === 'completed');
      const d = stageDuration(events, stage);
      if (d !== undefined) perStage[stage].push(d);
      else if (hasStart && hasEnd) incomplete++;
    }
    const subDone = events.find(
      (e) => e.stage === 'submission' && e.status === 'completed' && e.timeMs !== undefined,
    );
    const confDone = events.find(
      (e) => e.stage === 'confirmation' && e.status === 'completed' && e.timeMs !== undefined,
    );
    if (subDone && confDone && (confDone.timeMs as number) >= (subDone.timeMs as number))
      confirmDelays.push((confDone.timeMs as number) - (subDone.timeMs as number));
    if (events.filter((e) => e.status === 'recovered' || e.status === 'retry').length >= 2)
      repeated++;
  }

  const errorsByCategory: Partial<Record<ErrorCategory, number>> = {};
  for (const e of inWindow)
    if (e.status === 'failed' && e.errorCategory)
      errorsByCategory[e.errorCategory] = (errorsByCategory[e.errorCategory] ?? 0) + 1;

  const finished = succeeded + failed;
  return {
    window,
    totalWorkflows: byWorkflow.size,
    succeeded,
    failed,
    pending,
    stageDurations: Object.fromEntries(
      WORKFLOW_STAGES.map((s) => [s, summarize(perStage[s])]),
    ) as Metrics['stageDurations'],
    confirmationDelay: summarize(confirmDelays),
    retries: inWindow.filter((e) => e.status === 'retry').length,
    recoveries: inWindow.filter((e) => e.status === 'recovered').length,
    workflowsWithRepeatedRecovery: repeated,
    errorsByCategory,
    failureRate:
      finished === 0
        ? { available: false, reason: 'no finished workflows in this window' }
        : { available: true, value: failed / finished },
    dataQuality: {
      eventsUsed: inWindow.length,
      eventsWithoutTimestamp: inWindow.filter((e) => e.timeMs === undefined).length,
      incompleteStageDurations: incomplete,
    },
  };
}
