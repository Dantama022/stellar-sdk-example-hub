# Transaction workflow circuit breaker

Run `npx ts-node examples/transaction-workflow-circuit-breaker/index.ts` for a
mock outage demonstration. Use one `CircuitBreaker` per dependency. Inject a
clock for deterministic tests. The default failure classifier excludes
validation and authentication errors; inject a classifier for client-specific
failure categories.

The breaker gates availability only; it cannot establish transaction success
or failure. Reconcile an uncertain submission before retrying it. State is
in-memory and local to one process, and the example never signs or submits a
transaction.
