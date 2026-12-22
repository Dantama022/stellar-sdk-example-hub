# Transaction workflow observability and operational metrics (ISSUE-472)

Collects lifecycle events from Stellar transaction workflows, computes operational metrics, flags bottlenecks, and exports JSON, Prometheus text and dashboard-ready summaries. Collection and calculation are pure: nothing here builds, signs or submits a transaction, and visualization is left to the consumer.

```bash
npx ts-node examples/transaction-workflow-observability/index.ts
npx jest tests/transaction-workflow-observability.test.ts --coverage=false
```

## Flow

`RawLifecycleEvent` → `EventCollector` (normalize, dedupe, redact, retain) → `calculateMetrics` → `analyzePerformance` / `renderPrometheus` / `buildDashboardSummary` / `generateReport`

```ts
const c = new EventCollector({ retentionMs: 7 * 864e5, maxEvents: 50_000 });
c.record({ workflowId: 'wf-1', stage: 'submission', status: 'started', timestamp: Date.now() });
c.record({ workflowId: 'wf-1', stage: 'submission', status: 'failed', timestamp: Date.now(), errorMessage: 'connect ETIMEDOUT' });
const metrics = calculateMetrics(c.getEvents(), { fromMs, toMs });
```

Stages: preparation, validation, simulation, approval, signing (signature collection), submission, confirmation. Statuses: `started`, `completed`, `failed`, `retry`, `recovered`.

## Metric semantics

- Durations are milliseconds. A stage duration is `completed - started` for that stage within one workflow; if either timestamp is missing, invalid, or the result is negative, it is **excluded** and counted in `dataQuality`.
- **Confirmation delay** = submission completed → confirmation completed. It measures *this application's* observation of a transaction, **not** Stellar network health.
- Workflow status: `succeeded` = confirmation completed; `failed` = its latest timed event is a failure; otherwise `pending`.
- `failureRate` = failed ÷ (succeeded + failed); pending workflows are excluded.
- **Unavailable ≠ zero.** Anything not computable is `{ available: false, reason }`. In Prometheus output such series are omitted, never written as 0.
- Latency is summarized as count, mean, p50, p95 (nearest rank) and max, not just the average.
- Duplicate events (same workflow, stage, status, attempt) are rejected and cannot inflate counts; retries and recoveries carry their `attempt` number.

## Error classification

`classifyError(stage, code, message)` → `validation | authorization | simulation | submission | network | confirmation_lookup | persistence_recovery | unknown`. Patterns win over the stage fallback. The original reference is kept via `safeErrorRef`, with secret seeds, long base64 (XDR) and 64-hex hashes replaced and the text truncated.

## Performance analysis

`analyzePerformance(events, window, thresholds)` compares the window to the previous window of equal length and reports: stages whose p95 exceeds `thresholds.stageP95Ms`, failure-rate increases (percentage points), recurring error categories, and workflows with repeated retries/recoveries. Defaults in `DEFAULT_THRESHOLDS` are illustrative; tune them for your environment.

## Prometheus

```ts
renderPrometheus(metrics, { prefix: 'stellar_workflow', constLabels: { env: 'prod' } });
```

Series: `<prefix>_workflows{status}`, `_retries`, `_recoveries`, `_errors{category}`, `_stage_duration_seconds{stage,quantile}`, `_failure_ratio`. `renderHistogram` renders exact cumulative histograms from raw durations. Labels are limited to bounded sets (stage, status, category, plus your constant labels); `assertSafeLabels` rejects names like `tx_hash`, `account`, `workflow_id` and values that look like hashes or account ids. Scrape by serving the string from `/metrics`, or write it to a file for the node exporter's textfile collector.

## Data collection limitations

Metrics reflect only events the application emitted. Missing, duplicated or reordered events, clock skew between services, and workflows interrupted mid-way all reduce accuracy; the report lists these under `dataLimitations`. Retention is bounded by age and count, so long-window reports need a longer `retentionMs`.
