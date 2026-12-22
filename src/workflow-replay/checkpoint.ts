import { createHash } from 'node:crypto';
import { identifier } from './schema';
import { states, State } from './machine';

export interface Snapshot {
  workflowId: string;
  sequence: number;
  lastId: string;
  state: State;
  hash?: string;
  submitted: boolean;
}
export interface Checkpoint {
  revision: 1;
  snapshot: Snapshot;
  ids: string[];
  historyDigest: string;
  checksum: string;
}

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function checkpoint(snapshot: Snapshot, ids: string[], historyDigest: string): Checkpoint {
  const { workflowId, sequence, lastId, state, hash, submitted } = snapshot;
  const copy = { workflowId, sequence, lastId, state, hash, submitted };
  return {
    revision: 1,
    snapshot: copy,
    ids: [...ids],
    historyDigest,
    checksum: digest([1, copy, ids, historyDigest]),
  };
}

export function restore(input: Checkpoint, workflowId: string, trustedChecksum?: string) {
  const s = input?.snapshot;
  if (
    input?.revision !== 1 ||
    !s ||
    s.workflowId !== workflowId ||
    !states.includes(s.state) ||
    !Array.isArray(input.ids) ||
    !input.ids.length ||
    !input.ids.every(identifier) ||
    new Set(input.ids).size !== input.ids.length ||
    s.sequence !== input.ids.length ||
    s.lastId !== input.ids.at(-1) ||
    typeof s.submitted !== 'boolean' ||
    (s.hash !== undefined && !/^[0-9a-f]{64}$/.test(s.hash)) ||
    !/^[0-9a-f]{64}$/.test(input.historyDigest) ||
    (trustedChecksum !== undefined && trustedChecksum !== input.checksum) ||
    checkpoint(s, input.ids, input.historyDigest).checksum !== input.checksum
  )
    throw Error('Stale, damaged or incompatible checkpoint. Replay the original history');
  return checkpoint(s, input.ids, input.historyDigest);
}

export function compare(actual: Snapshot | undefined, saved?: Partial<Snapshot>) {
  if (!saved) return [];
  if (!actual) return [{ field: 'snapshot', reason: 'No valid events to compare' }];
  const keys: (keyof Snapshot)[] = [
    'workflowId',
    'sequence',
    'lastId',
    'state',
    'hash',
    'submitted',
  ];
  return keys
    .filter((k) => actual[k] !== saved[k])
    .map((field) => ({
      field,
      reason: saved[field] === undefined ? 'Missing persisted field' : 'Conflicting value',
      reconstructed: actual[field],
      persisted: saved[field],
    }));
}
