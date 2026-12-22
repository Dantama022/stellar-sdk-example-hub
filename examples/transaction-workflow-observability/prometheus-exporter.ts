import { Metrics, WORKFLOW_STAGES } from './types';

export interface ExportOptions {
  prefix?: string;
  /** Constant labels added to every series. Subject to the same cardinality guard. */
  constLabels?: Record<string, string>;
  /** Histogram bucket upper bounds in seconds. */
  buckets?: number[];
}

const FORBIDDEN_LABEL_NAMES =
  /^(tx_?hash|hash|account|address|source|public_?key|workflow_?id|wallet|envelope|xdr|secret)/i;
const HASH_LIKE = /^[0-9a-fA-F]{64}$/;
const ACCOUNT_LIKE = /^[GCM][A-Z2-7]{55,}$/;

export class HighCardinalityLabelError extends Error {
  constructor(label: string, why: string) {
    super(`Refusing label "${label}": ${why}`);
    this.name = 'HighCardinalityLabelError';
  }
}

export function assertSafeLabels(labels: Record<string, string>): void {
  for (const [k, v] of Object.entries(labels)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k))
      throw new HighCardinalityLabelError(k, 'invalid label name');
    if (FORBIDDEN_LABEL_NAMES.test(k))
      throw new HighCardinalityLabelError(k, 'identifier labels create unbounded cardinality');
    if (HASH_LIKE.test(v) || ACCOUNT_LIKE.test(v))
      throw new HighCardinalityLabelError(k, 'value looks like a transaction hash or account id');
  }
}

const esc = (v: string): string =>
  v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
function series(name: string, labels: Record<string, string>, value: number): string {
  assertSafeLabels(labels);
  const body = Object.entries(labels)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(',');
  return `${name}${body ? `{${body}}` : ''} ${value}`;
}

/**
 * Prometheus text exposition. Per-stage latency is exported as p50/p95/max
 * gauges plus count/sum, and unavailable metrics are OMITTED rather than
 * emitted as 0 (absence is meaningful in Prometheus).
 */
export function renderPrometheus(m: Metrics, options: ExportOptions = {}): string {
  const p = options.prefix ?? 'stellar_workflow';
  const base = options.constLabels ?? {};
  const out: string[] = [];
  const header = (name: string, help: string, type: string) =>
    out.push(`# HELP ${p}_${name} ${help}`, `# TYPE ${p}_${name} ${type}`);

  header('workflows', 'Workflows in the window by status.', 'gauge');
  for (const [status, n] of [
    ['succeeded', m.succeeded],
    ['failed', m.failed],
    ['pending', m.pending],
  ] as const) {
    out.push(series(`${p}_workflows`, { ...base, status }, n));
  }

  header('retries', 'Retry events in the window.', 'gauge');
  out.push(series(`${p}_retries`, base, m.retries));
  header('recoveries', 'Recovery events in the window.', 'gauge');
  out.push(series(`${p}_recoveries`, base, m.recoveries));

  header('errors', 'Failure events by error category.', 'gauge');
  for (const [category, n] of Object.entries(m.errorsByCategory))
    out.push(series(`${p}_errors`, { ...base, category }, n as number));

  header('stage_duration_seconds', 'Stage duration summary (p50/p95/max) in seconds.', 'gauge');
  for (const stage of WORKFLOW_STAGES) {
    const s = m.stageDurations[stage];
    if (!s.available) continue;
    out.push(
      series(`${p}_stage_duration_seconds`, { ...base, stage, quantile: '0.5' }, s.p50Ms / 1000),
    );
    out.push(
      series(`${p}_stage_duration_seconds`, { ...base, stage, quantile: '0.95' }, s.p95Ms / 1000),
    );
    out.push(
      series(`${p}_stage_duration_seconds`, { ...base, stage, quantile: '1' }, s.maxMs / 1000),
    );
  }
  if (m.failureRate.available) {
    header('failure_ratio', 'Failed / finished workflows.', 'gauge');
    out.push(series(`${p}_failure_ratio`, base, m.failureRate.value));
  }
  return out.join('\n') + '\n';
}

/** Exact histogram rendering for callers that keep raw durations. */
export function renderHistogram(
  name: string,
  durationsMs: number[],
  labels: Record<string, string> = {},
  buckets: number[] = [0.1, 0.5, 1, 2, 5, 10, 30, 60],
): string {
  const lines = [`# TYPE ${name} histogram`];
  const secs = durationsMs.map((d) => d / 1000);
  for (const b of buckets)
    lines.push(
      series(`${name}_bucket`, { ...labels, le: String(b) }, secs.filter((s) => s <= b).length),
    );
  lines.push(series(`${name}_bucket`, { ...labels, le: '+Inf' }, secs.length));
  lines.push(
    series(
      `${name}_sum`,
      labels,
      secs.reduce((a, b) => a + b, 0),
    ),
  );
  lines.push(series(`${name}_count`, labels, secs.length));
  return lines.join('\n') + '\n';
}
