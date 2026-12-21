import { advise, transition } from './machine';
import { Checkpoint, Snapshot, checkpoint, compare, digest, restore } from './checkpoint';
import { Decision, Delivery, DuplicatePolicy, order } from './ordering';
import { batches } from './schema';

interface Options {
  mode?: 'strict' | 'diagnostic';
  duplicates?: DuplicatePolicy;
  checkpoint?: Checkpoint;
  trustedChecksum?: string;
  saved?: Partial<Snapshot>;
  batchSize?: number;
}

export function replay(workflowId: string, deliveries: Iterable<Delivery>, options: Options = {}) {
  const start = options.checkpoint
    ? restore(options.checkpoint, workflowId, options.trustedChecksum)
    : undefined;
  if (options.trustedChecksum && !start) throw Error('Missing expected checkpoint');
  const ids = start?.ids ?? [];
  let chain = start?.historyDigest ?? digest([workflowId, 1]);
  let snapshot: Snapshot | undefined = start?.snapshot;
  const { ordered, stop, evidence, decisions, policy } = order(
    workflowId,
    deliveries,
    options.duplicates ?? 'reject',
    ids,
    options.batchSize,
  );
  const provenance: { id: string; sequence: number; source: number; applied: string[] }[] = [];
  processing: for (const batch of batches(ordered, options.batchSize))
    for (const entry of batch) {
      const { event: e, sequence, source, applied } = entry;
      if (sequence >= stop) break processing;
      const problem: string | undefined =
        transition(snapshot?.state, e.type, snapshot?.submitted ?? false) ??
        (snapshot?.hash && e.hash && e.hash !== snapshot.hash
          ? 'Conflicting transaction hash'
          : undefined);
      if (problem) {
        decisions.push({
          category: 'INVALID_TRANSITION',
          sequence,
          ids: [e.id],
          producers: [e.producer],
          predecessors: [e.previous],
          reason: problem,
          review: true,
        });
        break processing;
      }
      const submitted: boolean = e.type === 'submitted' || !!snapshot?.submitted;
      snapshot = {
        workflowId,
        sequence,
        lastId: e.id,
        state: e.type,
        hash: e.hash ?? snapshot?.hash,
        submitted,
      };
      ids.push(e.id);
      provenance.push({ id: e.id, sequence, source, applied });
      chain = digest([
        chain,
        e.id,
        source,
        applied,
        e.type,
        e.producer,
        e.timestamp,
        e.previous,
        e.sequence,
        e.hash,
        e.reason,
      ]);
    }
  const invalid = decisions
    .filter((d) => d.review)
    .sort(
      (a, b) =>
        a.sequence - b.sequence || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0),
    );
  const firstInvalid: Decision | undefined = invalid[0];
  const discrepancies = compare(snapshot, options.saved);
  const status = firstInvalid
    ? 'INVALID_HISTORY'
    : !snapshot
      ? 'EMPTY'
      : discrepancies.length
        ? 'SNAPSHOT_MISMATCH'
        : 'COMPLETE';
  const accepted = new Set(provenance.map((p) => p.id));
  const report = {
    workflowId,
    status,
    policy,
    processed: provenance.length,
    snapshot,
    provenance,
    firstInvalid,
    decisions,
    evidence,
    discrepancies,
    startedAtSequence: start?.snapshot.sequence ?? 0,
    checkpoint: !firstInvalid && snapshot ? checkpoint(snapshot, ids, chain) : undefined,
    manualReview: firstInvalid
      ? evidence.filter((delivery) => {
          const payload = delivery?.payload;
          const raw = payload as { id?: string; eventId?: string } | null;
          return !accepted.has(raw?.id ?? raw?.eventId ?? '');
        })
      : [],
    recommendation: firstInvalid
      ? 'Preserve the original records and investigate the first conflict'
      : discrepancies.length
        ? 'Verify the trusted history before repairing the snapshot'
        : advise(snapshot?.state),
  };
  if (options.mode === 'strict' && firstInvalid)
    throw Object.assign(Error(firstInvalid.reason), { report });
  return report;
}
