import { at } from '../../src/examples/450-envelope-workflows';
import { migrate, migrateBatch, registry, Registry } from '../../src/workflow-replay/schema';
import { replay } from '../../src/workflow-replay/replay';

const legacy = Object.freeze({
  version: 1,
  workflowId: 'demo',
  eventId: 'first',
  state: 'created',
  sequence: 1,
  timestamp: at,
  producer: 'worker',
});

test('lookup, deprecation, and duplicate registration', () => {
  const local = new Registry();
  const schema = registry.lookup(1);
  expect(schema.deprecated).toBe(true);
  local.register(schema);
  expect(() => local.register(schema)).toThrow();
  expect(() => registry.lookup(4)).toThrow();
});

test('explicit v1 to v2 to v3 preserves identity and original evidence', () => {
  const middle = migrate(legacy, 2).record;
  expect(middle).toMatchObject({ version: 2, id: 'first', state: 'created' });
  const current = migrate(middle).record;
  expect(current).toEqual(migrate(legacy).record);
  expect(migrate(current).compatibility).toBe('CURRENT');
  expect(migrate(legacy).renamed).toEqual(['eventId -> id', 'state -> type']);
  expect(legacy.eventId).toBe('first');
  expect(() => migrate(current, 2)).toThrow();
  expect(migrate(legacy)).toEqual(migrate(legacy));
});

test('rejects invalid versions, incomplete fields, and ambiguous renames', () => {
  for (const bad of [
    { version: 9 },
    { version: 2 },
    { version: 3 },
    { sequence: 0 },
    { producer: '' },
    { eventId: undefined },
    { id: 'conflicting' },
    { timestamp: 'yesterday' },
    { timestamp: '2026-02-30T00:00:00Z' },
    { hash: 'bad' },
    { state: 'bogus' },
  ])
    expect(() => migrate({ ...legacy, ...bad })).toThrow();
});

test('bounded preview and copy isolate errors and record provenance', () => {
  const input = [legacy, null, { ...legacy, version: 9 }];
  const preview = [...migrateBatch(input, at, true, 2)];
  expect(preview.map((b) => b.length)).toEqual([2, 1]);
  expect(preview[0][0]).toMatchObject({ outcome: 'PREVIEW', original: legacy, copy: undefined });
  const copied = [...migrateBatch(input, at, false)].flat();
  expect(copied.map((r) => r.outcome)).toEqual(['COPIED', 'REJECTED', 'REJECTED']);
  expect(copied[0]).toMatchObject({
    source: 1,
    target: 3,
    at,
    applied: ['identity-v1.0', 'transition-v1.0'],
  });
  const report = replay('demo', [{ payload: legacy }]);
  expect(report.snapshot).toEqual(replay('demo', [{ payload: copied[0].copy }]).snapshot);
  expect(report.provenance[0].source).toBe(1);
});
