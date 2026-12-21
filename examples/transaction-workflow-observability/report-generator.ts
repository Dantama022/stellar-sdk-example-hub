import {
  analyzePerformance,
  DEFAULT_THRESHOLDS,
  Finding,
  PerformanceThresholds,
} from './performance-analyzer';
import { Metrics, NormalizedEvent } from './types';

export interface OperationalReport {
  period: { from: string; to: string };
  workflowVolume: number;
  successRate: number | null;
  failureRate: number | null;
  metrics: Metrics;
  findings: Finding[];
  dataLimitations: string[];
}

export function generateReport(
  events: NormalizedEvent[],
  window: { fromMs: number; toMs: number },
  thresholds: PerformanceThresholds = DEFAULT_THRESHOLDS,
): OperationalReport {
  const { current, findings } = analyzePerformance(events, window, thresholds);
  const finished = current.succeeded + current.failed;
  const limits: string[] = [
    "Confirmation latency measures this application's observation window, not Stellar network health.",
  ];
  if (current.dataQuality.eventsWithoutTimestamp)
    limits.push(
      `${current.dataQuality.eventsWithoutTimestamp} event(s) had no valid timestamp and were excluded from durations.`,
    );
  if (current.dataQuality.incompleteStageDurations)
    limits.push(
      `${current.dataQuality.incompleteStageDurations} stage duration(s) could not be computed (missing or inconsistent start/end).`,
    );
  if (current.pending)
    limits.push(
      `${current.pending} workflow(s) are still pending or have partial histories; they are excluded from success/failure rates.`,
    );
  if (!current.failureRate.available)
    limits.push('No finished workflows: rates are unavailable, not zero.');
  return {
    period: {
      from: new Date(window.fromMs).toISOString(),
      to: new Date(window.toMs).toISOString(),
    },
    workflowVolume: current.totalWorkflows,
    successRate: finished ? current.succeeded / finished : null,
    failureRate: finished ? current.failed / finished : null,
    metrics: current,
    findings,
    dataLimitations: limits,
  };
}

export function reportToText(r: OperationalReport): string {
  const pct = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
  return [
    `Period ${r.period.from} → ${r.period.to}`,
    `Workflows: ${r.workflowVolume} (success ${pct(r.successRate)}, failure ${pct(r.failureRate)})`,
    ...r.findings.map((f) => `  [${f.kind}] ${f.subject}: ${f.detail}`),
    ...r.dataLimitations.map((l) => `  note: ${l}`),
  ].join('\n');
}
