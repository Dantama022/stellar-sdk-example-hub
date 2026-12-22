# Transaction workflow compensation

Run `npx ts-node examples/transaction-workflow-compensation/index.ts` for a
mock-only plan. The planner includes only confirmed successful original
actions and orders compensations in reverse dependency order. Compensation
means a separately authorized corrective action, not a Stellar rollback.

Execution defaults to dry-run. A thrown submission moves to `REQUIRES_REVIEW`
because its outcome may be ambiguous; it is never automatically replayed.
The in-memory idempotency guard is for demonstration only and must be replaced
with durable shared storage for production. Reconcile original and
compensation transaction outcomes using the application's network client.
