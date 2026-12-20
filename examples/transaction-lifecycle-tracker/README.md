# Stellar Transaction Simulation, Approval, and Execution Lifecycle Tracker

Coordinates a Stellar transaction through explicit, auditable lifecycle states from preparation to ledger confirmation without automatically broadcasting transactions.

## Lifecycle States

`draft` -> `preflight_pending` -> `preflight_passed`/`preflight_failed` -> `simulation_pending` -> `simulation_passed`/`simulation_failed` -> `awaiting_approval` -> `approval_rejected` / `awaiting_signatures` -> `ready_for_submission` -> `submitted` -> `confirmed`/`failed`/`unknown` (and `expired`).

## Features

- Strict deterministic state machine (`lifecycle-state-machine.ts`)
- Fingerprint-bound simulation results rejecting stale reuse (`simulation-tracker.ts`)
- Separate tracking of application approvals and Stellar signatures (`approval-tracker.ts`)
- Idempotent submission attempt tracking (`submission-tracker.ts`)
- Resilient confirmation monitor that does not treat temporary lookup errors as execution failure (`confirmation-monitor.ts`)
- Complete transition audit trail and JSON/console report export (`audit-recorder.ts`, `report-generator.ts`)

## Usage

```bash
npx ts-node examples/transaction-lifecycle-tracker/index.ts
```

## Limitations

- Submission is simulated by default; real network broadcast requires explicit external integration.
- In-memory storage is used for the demo; production deployments require durable persistent storage.
- Never stores or exposes private signing keys.
