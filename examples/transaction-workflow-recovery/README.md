# Transaction workflow recovery and interrupted-execution resumption (ISSUE-471)

Recovers a Stellar transaction workflow after a crash, restart or network outage and decides what is **safe** to do next. It never blindly resubmits: a timed-out submission is *uncertain*, not failed.

Recovery code does not build, sign or submit transactions. Those are injected application callbacks (`StageActions`) and signing/submission each need explicit authorization.

```bash
npx ts-node examples/transaction-workflow-recovery/index.ts
npx jest tests/transaction-workflow-recovery.test.ts --coverage=false
```

## Modules

| File | Responsibility |
| --- | --- |
| `checkpoint-store.ts` | One JSON file per workflow, atomic temp-file + rename writes, validation, **refuses secrets** |
| `interruption-detector.ts` | From persisted state only: which stage was interrupted and whether its result may be unpersisted |
| `network-reconciler.ts` | Looks up known hashes, checks sequence conflict and time bounds; lookup errors ⇒ `unavailable` |
| `recovery-decision-engine.ts` | Pure function → one of the decisions below, with explanation and evidence |
| `retry-manager.ts` | Idempotency gate: completed stages not repeated, unknown submissions block resubmission, changed fingerprint blocks reuse |
| `recovery-executor.ts` | Executes only authorised, revalidated, non-submission-risk stages; supports `dryRun` |
| `audit-recorder.ts` | Ordered audit trail of state, interruption, reconciliation, decision, resumption, outcome |
| `report-generator.ts` | JSON and console reports |

## Decisions

`resume_stage` · `retry_safe_operation` · `await_network_confirmation` · `require_resubmission_review` · `require_manual_intervention` · `workflow_completed` · `recovery_blocked`

| Situation | Decision |
| --- | --- |
| Network shows the transaction confirmed (even if the checkpoint never recorded it) | `workflow_completed` |
| Preparation / validation / simulation interrupted | `retry_safe_operation` (read-only, automatable) |
| Approval / signing interrupted, or next stage not started | `resume_stage`, **requires authorization** + fresh validation |
| Submission/confirmation interrupted, tx not (yet) visible, lookup down | `await_network_confirmation` (never resubmit) |
| Network reports FAILED, time bounds expired, or sequence already consumed | `require_resubmission_review` |
| Submission interrupted and no hash persisted | `require_manual_intervention` |
| Transaction fingerprint changed | back to `validation`; if a submission may exist → review |

## Checkpoint contents

Workflow id, network passphrase, source account (public), unsigned-transaction fingerprint, transaction hash/sequence/time bounds, stage records, submission attempts. **No secret keys, seeds or signatures**: `FileCheckpointStore.save` throws on secret-bearing keys or secret-seed-shaped values.

## Limitations

- Atomic rename protects against torn writes, but there is no directory `fsync`; a power loss can lose the latest checkpoint. Use a database if you need durability.
- Reconciliation can only see what the injected `NetworkLookup` returns (RPC retention is limited). `not_found` is not proof a transaction was never submitted until its time bounds have passed.
- The stage the executor runs is marked `started` in the checkpoint *before* the callback, and stays `started` if the callback throws, so the next recovery treats it as uncertain.
- Only one process should recover a given workflow at a time; this example has no locking.
