import { batches, identifier, iso, normalize, Event } from './schema';

export interface Delivery {
  payload: unknown;
  receivedAt?: string;
}
export type Entry = ReturnType<typeof normalize> & { sequence: number };
export interface Decision {
  category: string;
  reason: string;
  ids: string[];
  producers: string[];
  predecessors: (string | undefined)[];
  sequence: number;
  review: boolean;
}
export type DuplicatePolicy = 'reject' | 'coalesce';

function canonical(event: Event) {
  const { id, workflowId, producer, type, timestamp, sequence, previous, hash, reason } = event;
  return JSON.stringify([
    id,
    workflowId,
    producer,
    type,
    timestamp,
    sequence,
    previous,
    hash,
    reason,
  ]);
}

export function order(
  workflowId: string,
  stream: Iterable<Delivery>,
  policy: DuplicatePolicy,
  prefix: readonly string[] = [],
  size = 256,
) {
  if (!identifier(workflowId) || !['reject', 'coalesce'].includes(policy))
    throw Error('Invalid workflow or duplicate policy');
  const evidence: Delivery[] = [];
  const decisions: Decision[] = [];
  const nodes = new Map<string, ReturnType<typeof normalize>>();
  const positions = new Map(prefix.map((id, i) => [id, i + 1]));
  const conflicts = new Set<string>();
  let stop = Infinity;
  function note(
    category: string,
    reason: string,
    events: Event[],
    sequence: number,
    review = true,
  ) {
    if (review) stop = Math.min(stop, sequence);
    decisions.push({
      category,
      reason,
      sequence,
      review,
      ids: events.map((e) => e.id),
      producers: events.map((e) => e.producer),
      predecessors: events.map((e) => e.previous),
    });
  }
  for (const batch of batches(stream, size))
    for (const delivery of batch) {
      const payload = delivery?.payload;
      const owner = (payload as Partial<Event> | undefined)?.workflowId;
      if (identifier(owner) && owner !== workflowId) continue;
      evidence.push(delivery);
      try {
        if (delivery?.receivedAt !== undefined && !iso(delivery.receivedAt))
          throw Error('Invalid receipt timestamp');
        const item = normalize(payload);
        const e = item.event;
        if (positions.has(e.id)) {
          note('STALE_CHECKPOINT', 'Event overlaps the checkpoint', [e], prefix.length + 1);
          continue;
        }
        const prior = nodes.get(e.id);
        if (prior) {
          const same = canonical(prior.event) === canonical(e) && item.source === prior.source;
          if (!same || policy === 'reject') conflicts.add(e.id);
          note(
            same ? 'DUPLICATE' : 'ID_CONFLICT',
            same ? 'Repeated delivery: ' + policy : 'Same ID has competing payloads',
            [prior.event, e],
            !same && (!e.sequence || !prior.event.sequence)
              ? prefix.length + 1
              : Math.min(e.sequence ?? Infinity, prior.event.sequence ?? Infinity),
            !same || policy === 'reject',
          );
        } else nodes.set(e.id, item);
      } catch (error) {
        const seq = (payload as Partial<Event> | undefined)?.sequence;
        note(
          'INVALID_EVENT',
          'Delivery ' + (evidence.length - 1) + ': ' + (error as Error).message,
          [],
          typeof seq === 'number' && Number.isSafeInteger(seq) && seq > 0 ? seq : prefix.length + 1,
        );
      }
    }

  // Walk predecessor chains iteratively so a long stream cannot exhaust the call stack.
  const visited = new Set<string>();
  for (const { event } of nodes.values()) {
    if (visited.has(event.id)) continue;
    const path: Event[] = [];
    const seen = new Map<string, number>();
    let cursor: Event | undefined = event;
    while (cursor && !visited.has(cursor.id)) {
      const index = seen.get(cursor.id);
      if (index !== undefined) {
        const cycle = path.slice(index);
        note(
          'CYCLE',
          'Circular predecessor chain',
          cycle,
          cycle.reduce((n, e) => Math.min(n, e.sequence ?? prefix.length + 1), Infinity),
        );
        break;
      }
      seen.set(cursor.id, path.length);
      path.push(cursor);
      cursor = cursor.previous ? nodes.get(cursor.previous)?.event : undefined;
    }
    while (path.length) {
      const e = path.pop()!;
      visited.add(e.id);
      const prev = e.previous ? positions.get(e.previous) : undefined;
      const seq =
        e.sequence ??
        (prev !== undefined ? prev + 1 : e.type === 'created' && !e.previous ? 1 : undefined);
      if (!seq || !Number.isSafeInteger(seq)) {
        note(
          'UNORDERED',
          'Provide a sequence or complete predecessor chain',
          [e],
          prefix.length + 1,
        );
        continue;
      }
      positions.set(e.id, seq);
      if (conflicts.has(e.id)) stop = Math.min(stop, seq);
      if (seq <= prefix.length) note('STALE_CHECKPOINT', 'Sequence already checkpointed', [e], seq);
      if (e.previous && prev === undefined)
        note('MISSING_PREDECESSOR', 'Missing ' + e.previous, [e], seq);
      else if (prev !== undefined && prev + 1 !== seq)
        note('DEPENDENCY_CONFLICT', 'Predecessor must be the immediately previous event', [e], seq);
    }
  }
  const slots = new Map<number, Entry>();
  for (const item of nodes.values()) {
    const sequence = positions.get(item.event.id);
    if (!sequence) continue;
    const existing = slots.get(sequence);
    if (existing)
      note(
        'COMPETING_TRANSITIONS',
        'Two events claim one logical position',
        [existing.event, item.event],
        sequence,
      );
    else slots.set(sequence, { ...item, sequence });
  }
  const ordered = [...slots.values()].sort((a, b) => a.sequence - b.sequence);
  let expected = prefix.length + 1;
  for (const { event, sequence } of ordered) {
    if (sequence > expected) {
      note('GAP', 'Missing sequence ' + expected, [event], expected);
      break;
    }
    expected = sequence + 1;
  }
  for (const d of decisions)
    if (!Number.isFinite(d.sequence)) d.sequence = positions.get(d.ids[0]) ?? prefix.length + 1;
  return { ordered, stop, evidence, decisions, policy };
}
