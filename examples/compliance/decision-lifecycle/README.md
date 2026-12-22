# Compliance Decision Lifecycle Audit and Historical Reconstruction (ISSUE-540)

Records application-level compliance decision events append-only, rebuilds current and historical state from them, and checks their integrity. It is not a Stellar protocol feature and needs no network access.

## Run

```bash
npx ts-node examples/compliance/decision-lifecycle/index.ts          # terminal summary
npx ts-node examples/compliance/decision-lifecycle/index.ts --json   # JSON reports
npx jest tests/compliance-decision-lifecycle --coverage=false
```

The demo covers complete, before/after appeal, invalid transition, missing event, modified event, identical timestamps and interrupted histories.

## Event structure

The caller supplies `eventId`, `decisionId`, `type`, `previousState`, `resultingState`, `timestamp`, `actorId`, and optionally `references` (evidence revisions, appeal, workflow, transaction) and string `metadata`. The store assigns `sequence`, `previousDigest` and `digest`.

```ts
const store = new LifecycleEventStore();
const result = store.append({
  eventId: 'e1', decisionId: 'd1', type: 'decision_created',
  previousState: null, resultingState: 'created',
  timestamp: '2026-12-01T00:00:00.000Z', actorId: 'system',
});
```

A refused append returns a reason and is listed in `rejections()`. It never becomes a lifecycle event.

## Transitions

Defaults are in `DEFAULT_TRANSITION_RULES`; pass your own rules to the store and reconstructor. The default path is created, verification, evidence review, approved or rejected, then optionally appeal (submitted, under review, resolved, outcome implemented) or revalidation, and closure.

A `correction` event names `correctsEventId`, gives `metadata.reason`, and may set the state going forward. The original event is unchanged, so earlier points still reconstruct as recorded. Restrict who may append corrections in your application.

## Ordering and reconstruction

Events are ordered by per-decision `sequence`, then `eventId`. Timestamps never decide order, so identical timestamps are unambiguous. Reconstruction returns `state: null` with a list of problems (and the `lastSafeState`) for gaps, duplicates, invalid transitions, or a time query where timestamps and sequence disagree.

## Integrity and limitations

Each digest is SHA-256 over canonical JSON (sorted keys) including the previous digest. `verifyIntegrity` detects altered, missing, duplicated and reordered events, and compares state snapshots.

- **This is not tamper-proof storage.** A local hash chain detects changes relative to a trusted digest. Anyone who can rewrite the store can recompute every digest.
- Removing the newest events leaves a valid chain. Supply a `TrustedAnchor` kept elsewhere to detect this or a full rewrite.
- Digests do not prove who recorded an event or that it is true.
- Damaged histories are reported, never repaired. Recover from a trusted copy, or investigate and append a correction.
- Storage is in memory and single-process.
- The model is self-contained: map appeal and review records to events through `references`.
