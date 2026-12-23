# Stellar Transaction Policy Progressive Rollout Manager

**Issue:** ISSUE-494

Demonstrates controlled, incremental deployment of transaction policy versions
through canary and progressive rollout strategies, including deterministic
workflow allocation, canary metric collection, promotion/pause rules, and
automatic/manual rollback.

> Policy progressive rollout is an application-level configuration operation.
> It does not modify Stellar ledger state, authorize transactions, or reverse
> transactions already submitted or confirmed on Stellar.

## Features

- **Typed rollout models**: stages, allocation percentages, promotion/pause/rollback conditions, statuses
- **Deterministic workflow assignment**: stable ID-based bucket assignment with configurable percentages
- **Canary evaluation metrics**: approval/rejection/manual review/indeterminate/failure rates, latency tracking
- **Promotion criteria**: minimum sample sizes, observation windows, configurable thresholds
- **Automatic rollback**: safety threshold violations trigger rollback to previous version
- **Manual promotion/pause**: authorized operators may promote or pause at will
- **Version comparison**: compare canary vs baseline policy using normalized fingerprints
- **Audit logging**: append-only event log for all rollout lifecycle events
- **Duplicate suppression**: idempotent event recording per rollout
- Deterministic offline demonstration (`index.ts`)

## Architecture

| Module | Responsibility |
|---|---|
| `types.ts` | Rollout, stage, metric, condition, and audit models |
| `fingerprint.ts` | Deterministic SHA-256 policy fingerprinting with normalized JSON |
| `workflow-assigner.ts` | Deterministic bucket assignment by stable workflow ID |
| `metrics-collector.ts` | Observation aggregation into approval/rejection/latency metrics |
| `promotion-rules.ts` | Promotion/pause/rollback criteria evaluation |
| `rollout-manager.ts` | Stage lifecycle: create, advance, pause, resume, promote, rollback |
| `rollout-coordinator.ts` | Full coordinator integrating registry, store, collector, and manager |
| `rollout-audit.ts` | Append-only immutable audit event log |
| `index.ts` | Complete demonstration with console output |

## Usage

Run the demonstration:

```bash
npx ts-node examples/transaction-policy-progressive-rollout/index.ts
```

Machine-readable output:

```bash
npx ts-node examples/transaction-policy-progressive-rollout/index.ts --json
```

## Rollout Lifecycle

### Statuses: `DRAFT -> CANARY -> PROMOTING -> COMPLETED`, with terminal `FAILED`, `ROLLED_BACK`, and `PAUSED` states.

1. `createRollout()` initializes a rollout with staged allocation percentages
2. `assignWorkflowsDeterministic()` assigns workflows to canary/baseline buckets using stable hash
3. `evaluateStage()` collects metrics and evaluates promotion/pause/rollback conditions
4. `advanceStage()` moves to the next stage with increased allocation
5. `promoteRollout()` transitions to PROMOTING state (authorized operators only)
6. `activateDeployment()` style activation commits the new active version
7. A simulated safety violation triggers `rollbackRollout()` to restore the prior version

## Workflow Assignment

Workflows are deterministically assigned to canary or baseline buckets:

- Each workflow ID produces a stable hash based on its string content and evaluation order
- The top two digits of the hash modulo 100 determine the allocation bucket
- If `bucket < allocationPercentage%`, the workflow goes to the canary; otherwise baseline
- Re-executing with the same workflow IDs and order produces identical assignments
- Excluded workflow IDs are skipped and recorded separately

## Promotion and Pause Rules

### Promotion criteria (configurable per stage):

- Minimum sample size of observed evaluations (default: 50)
- Baseline minimum sample size for comparison
- Observation window (default: 60 seconds)
- Thresholds on: approval rate, rejection rate, manual review rate, indeterminate rate, evaluation failure rate, average latency, p95 latency
- Version comparison requirements
- Maximum allowed rate increases over baseline

### Pause conditions: any configured metric condition that, when matched,
prevents promotion and may pause the rollout entirely.

### Rollback conditions: any configured metric condition that, when matched,
triggers automatic rollback to the previous active policy version.

## Audit and Observability

`RolloutAuditLog` stores immutable events for:

- `ROLLOUT_CREATED`, `STAGE_STARTED`, `ALLOCATION_CHANGED`
- `METRIC_SNAPSHOT`, `PROMOTION_EVALUATED`
- `STAGE_PROMOTED`, `ROLLOUT_PAUSED`, `ROLLOUT_RESUMED`
- `ROLLOUT_COMPLETED`, `ROLLOUT_FAILED`, `ROLLBACK_STARTED`
- `ROLLBACK_COMPLETED`, `ROLLOUT_ROLLED_BACK`, `OPERATOR_ACTION`

Each event includes event ID, type, timestamp, rollout ID, policy ID,
version, environment, actor, and free-form details.

## Limitations

- The manager and collector are in-memory for local demonstration.
- Audit records intentionally contain no secrets or credentials.
- Workflow assignment is deterministic given the same IDs and order.
- Metric collection is independent of private keys and signing credentials.
- Promotion/pause/rollback decisions are based on configurable thresholds;
  production systems must set appropriate values for their risk tolerance.
- The demonstration does not modify any Stellar ledger state.

## Testing

Test coverage includes:

- Rollout creation and stage lifecycle
- Deterministic workflow assignment across repeated evaluations
- Promotion criteria evaluation (sample sizes, thresholds)
- Pause condition triggering and resume logic
- Rollback condition triggering and recovery
- Audit event recording and deduplication
- Metric aggregation and comparison

Run tests:

```bash
npx jest tests/transaction-policy-progressive-rollout.test.ts
```