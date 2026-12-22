# Transaction workflow SLA monitoring and breach detection (ISSUE-473)

Evaluates Stellar transaction workflows against configurable, versioned **application-level** SLAs, detects breaches, and reports them. These are operational targets for *your* workflow stages; Stellar itself provides no SLA guarantees, and a slow confirmation says nothing definitive about network health.

The monitor reads timing records only. It imports no Stellar SDK code and has no way to sign, submit or modify a transaction (a test enforces that for every module in this directory).

```bash
npx ts-node examples/transaction-workflow-sla-monitor/index.ts
npx jest tests/transaction-workflow-sla-monitor.test.ts --coverage=false
```

## Policies

```ts
{
  policyId: 'payment-default', version: 1, workflowType: 'payment', enabled: true,
  measure: 'wall_clock',                       // elapsed real time, incl. waiting on humans/retries
  stages: {
    approval:     { maxDurationMs: 4 * 3600_000, warnAtRatio: 0.75 },
    confirmation: { maxDurationMs: 60_000,       warnAtRatio: 0.5 },
  },
}
```

`validatePolicy` checks id, positive-integer version, workflow type, known stages, positive finite limits and `warnAtRatio ∈ (0, 1]` (default 0.8). `PolicyRegistry.register` rejects invalid policies and refuses to overwrite an existing `(policyId, version)`; to change rules, register `version + 1`. Example policies are illustrative, not production recommendations.

## Outcomes

| Outcome | Meaning |
| --- | --- |
| `within_sla` | Pending, under the warning point |
| `approaching_deadline` | Pending, elapsed ≥ `warnAtRatio × max` and not yet over |
| `breached` | Pending, elapsed **strictly greater** than max (exactly at max is not a breach) |
| `completed_within_sla` / `completed_after_sla` | Judged on the actual `completedAt − startedAt`, never on current status |
| `not_evaluable` | Missing/invalid start or completion, completion before start, or start in the future. Never counted as compliant |

Stages with no monitoring record (not reached yet) produce no evaluation, so a stage cannot be "late" before it starts. Severity: `minor` (<1.5× expected), `major` (≥1.5×), `critical` (≥2×).

## Breaches, notifications, versioning

- `BreachDetector` keys breaches on workflow + stage + policy version: re-evaluating a still-overdue stage does not re-report it, and a pending breach that later completes updates the same record. One workflow can breach several stages.
- `NotificationDispatcher` sends each warning/breach once per policy version to optional `Notifier`s (`ConsoleNotifier` included). A notifier that throws or rejects is isolated and counted in `failures`; it never interrupts evaluation.
- `SlaMonitor` **pins** a workflow to the latest active policy version at its first evaluation. A policy update therefore applies to *new* workflows only; in-flight workflows finish under the rules they started with. Finished stage evaluations are stored (frozen) with their policy version and are never re-judged, so reports do not change when policies do.

## Analytics

`analyzeHistory(snapshots, { fromMs, toMs, bucketMs, recurringThreshold })` returns compliance % (excluding `not_evaluable`, which is reported separately), compliance per workflow type, breach frequency per bucket, recurring breaching stages, and mean/p50/p95 durations of completed runs (`available: false` when there are none).

## Operational notes

- Times are epoch milliseconds (UTC); ISO strings are accepted and parsed. Invalid or inconsistent timestamps produce `not_evaluable` rather than a guess.
- Persisting `StageEvaluation`/`BreachRecord` is left to the caller (the demo keeps them in memory). If monitoring is interrupted, re-run `evaluate` later: pending stages are re-judged against the new `now`, completed ones keep their stored result.
