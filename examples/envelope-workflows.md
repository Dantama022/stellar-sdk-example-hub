# Envelope integrity and event replay

From a configured checkout run `npm run run-example -- 450-envelope-workflows`.
The example uses synthetic Testnet public addresses and local events. It needs no
seeds, credentials or network access. Focused Jest cases live in `tests/workflow-replay`.
Run them with `npm test -- --runInBand tests/workflow-replay --coverage=false`.

## Envelope transport (#668)

Use `serialize(tx)`, `deserialize(base64, networkPassphrase, maxBytes)` and
`audit(base64, networkPassphrase, { expected: trustedBase64, maxBytes: 65536 })`
from `src/workflow-replay/envelope.ts`. The limit applies to decoded bytes.
Require canonical padded Base64 without whitespace. The SDK parses V1 and fee-bump
envelopes. V0 and other discriminants are outside this example. The audit reports
fee, sequence, source, operation count, memo type, optional bounds and signature
counts. A fee bump has a separate fee payer, outer bid and signature count.

Keep XDR and memo contents out of logs. A substituted payment can successfully
round-trip. Compare against an independently retained original to detect that case.
The passphrase comes from trusted configuration. Serialization cannot establish
the intended network, authorization, signatures, balance or ledger acceptance.

## Event contracts and migration (#710)

The remaining modules in `src/workflow-replay` accept JSON events independently of XDR.
Each event describes entry into its named state.

```json
{"version":1,"workflowId":"demo","eventId":"e1","state":"created","sequence":1,"producer":"worker-a","timestamp":"2026-01-01T00:00:00Z"}
```

| Version | Required identity and state fields | Migration |
| --- | --- | --- |
| 1, deprecated | eventId, state | identity-v1.0 renames eventId to id |
| 2, deprecated | id, state | transition-v1.0 renames state to type |
| 3, current | id, type | Validate directly |

All versions also require version, workflowId, producer and UTC timestamp.
Use whole seconds or three fractional digits and a Z suffix. Optional fields
are positive integer sequence, previous event ID, lowercase 64-hex transaction
hash and reason (up to 512 characters). Unknown fields, ambiguous renames and
unsupported versions are rejected. No missing historical fields are invented.

```ts
const at = '2026-01-01T00:00:00Z';
const preview = [...migrateBatch(records, at, true, 128)];
const copies = [...migrateBatch(records, at, false, 128)];
```

The schema registry validates every intermediate copy. Both modes keep the input
reference and report individual failures, versioned steps and breaking renames.
The caller supplies audit time, which never orders replay. Store derived copies
separately. A rename preserves meaning only under the documented contract.
Rollback means selecting retained originals with the compatible reader.
No automatic downgrade or replacement of historical evidence is provided.

## Ordering and reconstruction (#709 and #711)

Wrap each payload as `{ payload, receivedAt }`. Receipt time is optional and
separate from producer time. The ordering module selects a workflow and builds
a single-predecessor graph. Sequence starts at one. An unnumbered creation can
start the chain. Other unnumbered events require a resolvable immediate predecessor.
Explicit sequences and links must agree. Neither clock nor arrival order breaks ties.

```ts
const first = replay('demo', deliveries, { duplicates: 'coalesce', batchSize: 128 });
const resumed = replay('demo', laterDeliveries, {
  checkpoint: first.checkpoint, trustedChecksum, saved: persistedSnapshot,
});
```

The default rejects duplicate IDs. Coalescing accepts only equivalent deliveries
in the same schema. Conflicting IDs, competing slots, gaps, cycles, contradictory
hashes and invalid transitions stop replay at the uncontested prefix. Diagnostic
mode returns decisions and evidence. Strict mode throws with the report attached.
After manual reconciliation, retain the original history and replay a separate
reviewed input. Never infer precedence from timestamps or choose a business
outcome by producer name.

The machine follows created, prepared, validated, optional simulated,
awaiting_approval, approved, optional repeated partially_signed, ready_to_submit,
submitted and confirmed. Failed and confirmed are terminal. Interruptions can
lead to recovery_pending or failure. Recovery before submission may resume at
prepared. After submission, reconcile the existing reference before recording
confirmation or failure. The transition table in machine.ts is authoritative.

Example output when confirmation and recovery compete for position eight

```json
{"status":"INVALID_HISTORY","processed":7,"snapshot":{"state":"submitted"},"firstInvalid":{"category":"COMPETING_TRANSITIONS","sequence":8}}
```

COMPLETE means all available events replayed. It says nothing about ledger finality.
Check ledger history independently even for a recorded confirmation. Snapshot
differences are reported separately from invalid events. An invalid history never
publishes a checkpoint. Pass only the suffix after a trusted checkpoint and
compare with full replay when possible.

## Retention and trust

Checkpoints contain prior IDs, the last state and a checksum over a chained history
digest and metadata. Keep a trusted checksum independently. A checksum alone cannot
authenticate producers or prove that no later events exist. Verify original audit
evidence before migration. Keep original events, ingestion metadata and decisions
separate and protect them from edits. The report holds input references, so callers
must also treat them as immutable. Increment the checkpoint revision and rebuild
from history when changing state semantics or migration rules.

Migration streams bounded batches. Replay batches ingestion and application but
retains evidence and indexes for conflict analysis. It needs linear memory and
O(n log n) ordering time. Use durable external indexing for larger histories.
The workflow model is local to this example and makes no live transaction calls.
