# Transaction workflow checkpointing

Run `npx ts-node examples/transaction-workflow-checkpointing/index.ts` for a
mock recovery demonstration. Checkpoints are versioned and SHA-256 checked for
accidental modification; this checksum is not proof of authenticity or ledger
execution. `restoreCheckpoint` reconciles every transaction hash and reports
failed, uncertain, or not-found outcomes for review instead of replaying them.

`MemoryCheckpointStore` is demonstration-only. Replace it with atomic,
transactional durable storage for production and serialize concurrent recovery
of the same workflow. The default example is dry-run and performs no network
calls or real transactions.
