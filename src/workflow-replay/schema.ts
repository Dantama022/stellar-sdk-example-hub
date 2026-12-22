import { states, State } from './machine';

export interface Event {
  version: 3;
  id: string;
  workflowId: string;
  type: State;
  producer: string;
  timestamp: string;
  sequence?: number;
  previous?: string;
  hash?: string;
  reason?: string;
}
type Raw = Record<string, unknown>;
export interface Schema {
  version: number;
  deprecated: boolean;
  types: readonly State[];
  validate: (row: Raw) => void;
}

export class Registry {
  private readonly entries = new Map<number, Schema>();
  register(schema: Schema) {
    if (
      !Number.isSafeInteger(schema.version) ||
      schema.version < 1 ||
      this.entries.has(schema.version)
    )
      throw Error('Invalid or duplicate schema registration');
    this.entries.set(
      schema.version,
      Object.freeze({ ...schema, types: Object.freeze([...schema.types]) }),
    );
  }
  lookup(version: number) {
    const schema = this.entries.get(version);
    if (!schema)
      throw Error('Unsupported schema version. Check the producer and migration registry');
    return schema;
  }
}

export function iso(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z')
  );
}

export function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(value);
}

export const registry = new Registry();
for (const version of [1, 2, 3]) {
  const id = version === 1 ? 'eventId' : 'id';
  const type = version < 3 ? 'state' : 'type';
  const fields = [
    'version',
    id,
    type,
    'producer',
    'workflowId',
    'timestamp',
    'sequence',
    'previous',
    'hash',
    'reason',
  ];
  registry.register({
    version,
    deprecated: version < 3,
    types: states,
    validate(row) {
      if (row.version !== version || Object.keys(row).some((key) => !fields.includes(key)))
        throw Error('Unexpected fields or schema mismatch');
      if (
        ![row[id], row.workflowId, row.producer].every(identifier) ||
        !states.includes(row[type] as State) ||
        !iso(row.timestamp)
      )
        throw Error('Missing or malformed identity, producer, state or UTC timestamp');
      if (
        row.sequence !== undefined &&
        (!Number.isSafeInteger(row.sequence) || Number(row.sequence) < 1)
      )
        throw Error('Sequence must be a positive integer');
      if (row.previous !== undefined && !identifier(row.previous))
        throw Error('Invalid predecessor');
      if (
        row.hash !== undefined &&
        (typeof row.hash !== 'string' || !/^[0-9a-f]{64}$/.test(row.hash))
      )
        throw Error('Invalid transaction hash');
      if (row.reason !== undefined && (typeof row.reason !== 'string' || row.reason.length > 512))
        throw Error('Invalid transition reason');
    },
  });
}

const steps: Record<number, { name: string; rename: string; apply: (row: Raw) => Raw }> = {
  1: {
    name: 'identity-v1.0',
    rename: 'eventId -> id',
    apply: ({ eventId, ...rest }) => ({ ...rest, id: eventId, version: 2 }),
  },
  2: {
    name: 'transition-v1.0',
    rename: 'state -> type',
    apply: ({ state, ...rest }) => ({ ...rest, type: state, version: 3 }),
  },
};

export function migrate(input: unknown, target = 3) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Expected an event object');
  let row: Raw = { ...(input as Raw) };
  const source = row.version;
  if (typeof source !== 'number') throw Error('Missing numeric schema version');
  registry.lookup(source).validate(row);
  if (target < source || target > 3 || !Number.isInteger(target))
    throw Error('No supported migration path');
  const applied: string[] = [];
  const renamed: string[] = [];
  for (let v = source; v < target; v++) {
    const step = steps[v];
    if (!step) throw Error('No migration registered');
    row = step.apply(row);
    registry.lookup(v + 1).validate(row);
    applied.push(step.name);
    renamed.push(step.rename);
  }
  return {
    source,
    target,
    applied,
    renamed,
    removed: renamed.map((rename) => rename.split(' -> ')[0]),
    newlyRequired: renamed.map((rename) => rename.split(' -> ')[1]),
    record: row,
    compatibility: source === target ? 'CURRENT' : 'BREAKING_RENAME',
  };
}

export function normalize(input: unknown) {
  const result = migrate(input);
  const event = result.record as unknown as Event;
  return { event, source: result.source, applied: result.applied };
}

export function* batches<T>(items: Iterable<T>, size = 256) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 10000) throw Error('Invalid batch size');
  let batch: T[] = [];
  for (const item of items) {
    batch.push(item);
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

export function* migrateBatch(inputs: Iterable<unknown>, at: string, preview = true, size = 256) {
  if (!iso(at)) throw Error('Supply a UTC migration timestamp');
  for (const batch of batches(inputs, size)) {
    yield batch.map((original) => {
      const source = (original as Raw | null)?.version;
      try {
        const { record, ...info } = migrate(original);
        return {
          original,
          at,
          ...info,
          outcome: preview ? 'PREVIEW' : 'COPIED',
          preview: preview ? record : undefined,
          copy: preview ? undefined : record,
        };
      } catch (error) {
        return {
          original,
          at,
          source,
          target: 3,
          outcome: 'REJECTED',
          reason: (error as Error).message,
        };
      }
    });
  }
}
