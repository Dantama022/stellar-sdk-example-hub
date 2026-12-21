import { SlaOutcome, SlaStage, StageEvaluation } from './types';

const COMPLIANT: SlaOutcome[] = ['within_sla', 'approaching_deadline', 'completed_within_sla'];
const BREACHED: SlaOutcome[] = ['breached', 'completed_after_sla'];

export interface ComplianceStats {
  evaluated: number;
  compliant: number;
  breached: number;
  notEvaluable: number;
  /** Percent of evaluable stage runs that met their SLA; null when none were evaluable. */
  compliancePct: number | null;
}

export interface AnalyticsOptions {
  fromMs?: number;
  toMs?: number;
  /** Bucket size for breach frequency. Default 24h. */
  bucketMs?: number;
  /** A stage with at least this many breaches is "recurring". Default 3. */
  recurringThreshold?: number;
}

function stats(items: StageEvaluation[]): ComplianceStats {
  const compliant = items.filter((e) => COMPLIANT.includes(e.outcome)).length;
  const breached = items.filter((e) => BREACHED.includes(e.outcome)).length;
  const notEvaluable = items.filter((e) => e.outcome === 'not_evaluable').length;
  const evaluated = compliant + breached;
  return {
    evaluated,
    compliant,
    breached,
    notEvaluable,
    compliancePct: evaluated ? (compliant / evaluated) * 100 : null,
  };
}

function pct(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1];
}

/**
 * `history` must hold the stored evaluation snapshots (one final snapshot per
 * workflow+stage). Because snapshots carry the policy version they were judged
 * under, these numbers never change when a policy is later edited.
 */
export function analyzeHistory(history: StageEvaluation[], options: AnalyticsOptions = {}) {
  const inWindow = history.filter(
    (e) =>
      (options.fromMs === undefined || e.evaluatedAt >= options.fromMs) &&
      (options.toMs === undefined || e.evaluatedAt < options.toMs),
  );
  const bucketMs = options.bucketMs ?? 24 * 3600_000;
  const origin = options.fromMs ?? Math.min(...inWindow.map((e) => e.evaluatedAt), Date.now());

  const breachFrequency = new Map<number, number>();
  for (const e of inWindow) {
    if (!BREACHED.includes(e.outcome)) continue;
    const bucket = origin + Math.floor((e.evaluatedAt - origin) / bucketMs) * bucketMs;
    breachFrequency.set(bucket, (breachFrequency.get(bucket) ?? 0) + 1);
  }

  const breachesByStage = new Map<SlaStage, number>();
  inWindow
    .filter((e) => BREACHED.includes(e.outcome))
    .forEach((e) => breachesByStage.set(e.stage, (breachesByStage.get(e.stage) ?? 0) + 1));

  const types = [...new Set(inWindow.map((e) => e.workflowType))].sort();
  const durations = inWindow
    .filter((e) => e.completed && e.actualMs !== undefined && e.outcome !== 'not_evaluable')
    .map((e) => e.actualMs as number)
    .sort((a, b) => a - b);

  return {
    overall: stats(inWindow),
    byWorkflowType: Object.fromEntries(
      types.map((t) => [t, stats(inWindow.filter((e) => e.workflowType === t))]),
    ),
    breachFrequency: [...breachFrequency.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([startMs, count]) => ({ startMs, count })),
    recurringStages: [...breachesByStage.entries()]
      .filter(([, n]) => n >= (options.recurringThreshold ?? 3))
      .map(([stage, breaches]) => ({ stage, breaches }))
      .sort((a, b) => b.breaches - a.breaches),
    duration: durations.length
      ? {
          available: true as const,
          count: durations.length,
          meanMs: durations.reduce((a, b) => a + b, 0) / durations.length,
          p50Ms: pct(durations, 50),
          p95Ms: pct(durations, 95),
        }
      : { available: false as const, reason: 'no completed stage runs in window' },
    notEvaluable: inWindow.filter((e) => e.outcome === 'not_evaluable').length,
  };
}
