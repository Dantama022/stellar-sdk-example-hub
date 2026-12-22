# Transaction workflow rate limiting

Run `npx ts-node examples/transaction-workflow-rate-limiter/index.ts` for a
mock-only burst demonstration. `RequestScheduler` is an in-process FIFO
scheduler; create a separate instance and policy for each dependency or for
reads versus submissions. It enforces token-bucket rate/burst limits,
concurrency, a configurable minimum delay, and bounded pending work. A 429 response lowers the adaptive rate
and defers queued work using `Retry-After` when present, otherwise a bounded
one-second cooldown. Sustained success restores throughput gradually. A failed
operation is rejected to its caller and never automatically retried.

Application request throttling is independent of Stellar transaction fees,
account sequence coordination, and ledger inclusion. For transaction
submissions, reconcile an ambiguous outcome before deciding whether another
submission is safe. This in-memory scheduler does not coordinate multiple
processes; use shared coordination for distributed workers.
