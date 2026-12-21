# Transaction workflow audit log: integrity and tamper detection (ISSUE-474)

An append-only audit log for Stellar transaction workflows (preparation → validation → simulation → approval → signing → submission → confirmation). Each event is hash-chained to its predecessor so modification, removal and reordering are detectable.

This example is independent of transaction construction and submission. It never signs or submits anything.

## Run

```bash
npx ts-node examples/transaction-audit-integrity/index.ts
npx jest tests/transaction-audit-integrity.test.ts --coverage=false
```

## Architecture

| File | Role |
| --- | --- |
| `types.ts` | Event, checkpoint and result shapes |
| `event-serializer.ts` | Canonical serialization (sorted keys at every level) |
| `hash-chain.ts` | SHA-256 (`node:crypto`), genesis hash, event hashing |
| `metadata-redactor.ts` | Redacts secrets **before** persistence |
| `audit-storage.ts` | `AppendOnlyAuditLog` (append, ordered reads, duplicate/id validation) |
| `integrity-verifier.ts` | Recomputes hashes, checks links, gaps, order, duplicates |
| `tamper-detector.ts` | Groups issues into tamper categories; field-name diffs against a trusted copy |
| `checkpoint-manager.ts` | Export / verify external checkpoints |
| `audit-inspector.ts` | Per-workflow timeline and verified export |

### Event format

```json
{
  "eventId": "evt-3", "sequence": 3, "workflowId": "wf-1",
  "eventType": "approval.completed", "stage": "approval", "outcome": "succeeded",
  "timestamp": "2026-01-01T00:00:03.000Z",
  "metadata": { "attempt": 1 }, "txHash": "<optional 64 hex>",
  "prevHash": "<hash of event 2, or GENESIS_HASH>", "hash": "<sha256>"
}
```

`hash = SHA-256("audit-event:v1\n" + canonicalJson(event without hash))`. Canonical JSON sorts keys recursively, so the bytes do not depend on how an object was built. The first event's `prevHash` is `GENESIS_HASH` = `SHA-256("stellar-audit-chain:genesis:v1")`.

## What is detected

| Tampering | Reported as |
| --- | --- |
| Modified content, timestamp, workflow id | `HASH_MISMATCH` on that event |
| Edited **and re-hashed** event | `PREV_HASH_BROKEN` on the next event |
| Altered previous hash | `HASH_MISMATCH` / `PREV_HASH_BROKEN` |
| Removed events | `SEQUENCE_GAP`, `PREV_HASH_BROKEN`, `GENESIS_INVALID` |
| Reordered records | `SEQUENCE_REORDERED` |
| Duplicate event ids | `DUPLICATE_EVENT_ID` |
| Timestamp going backwards | `TIMESTAMP_REGRESSION` (warning only: clocks skew) |
| Corrupt records | `MALFORMED_EVENT` (verification continues) |

Reports name the event and explain the failure; they never include metadata values.

## Checkpoints

`createCheckpoint(events)` captures the latest sequence and hash; `exportCheckpoint` serializes it as JSON; `verifyAgainstCheckpoint(events, json)` checks a log against it. A checkpoint older than the log is fine (`outdated: true`); a log shorter than, or disagreeing with, the checkpoint fails.

**Store checkpoints independently** (a different host, a ticket, a signed commit, an object store with retention lock). Someone who can rewrite the whole log can also recompute every hash and any checkpoint stored next to it; only a checkpoint they cannot reach exposes that (see the `wholesale rewrite` test).

## Security limitations (read this)

- A valid chain shows the log is **internally consistent**. It does **not** prove who created an event, that its timestamp is true, or that the workflow really happened. `verifyChain` returns `provesAuthenticity: false` always.
- A local hash chain cannot detect an attacker who rewrites the **entire** log, recomputing every hash. Only independently stored checkpoints (or signatures, which this example does not implement) can.
- Truncating the tail of the log leaves a valid shorter chain; again only a checkpoint reveals it.
- "Append-only" is enforced by this API only; the in-memory store has no durability. Persisting to disk or a database is out of scope.
- Audit-log integrity is unrelated to Stellar **ledger** verification. `txHash` is an unverified reference.
- Metadata is redacted by key name (`secret`, `seed`, `token`, `xdr`, `envelope`, …) and by Stellar secret-seed pattern, and must be primitive. Redaction is best-effort: do not pass sensitive data and rely on it. Never log secret seeds or complete signed envelopes.
- A chain valid ≠ a complete workflow: `inspectWorkflow` reports `chainValid` and `businessComplete` separately.
