import { history, at } from '../../src/examples/450-envelope-workflows';
import { transition, transitions, states, State } from '../../src/workflow-replay/machine';
import { replay } from '../../src/workflow-replay/replay';

const rows = history();
const run = (input: typeof rows) => replay('demo', input);

test('state table, terminal states and recovery prerequisites', () => {
  for (const from of states)
    for (const to of states) {
      const valid = transitions[from].includes(to);
      expect(!transition(from, to, to === 'confirmed')).toBe(valid);
    }
  expect(transition('recovery_pending', 'confirmed', false)).toBeDefined();
  expect(transition('recovery_pending', 'prepared', true)).toBeDefined();
  expect(transitions.confirmed).toEqual([]);
  expect(transitions.failed).toEqual([]);
  expect(
    run(history(['created', 'interrupted', 'recovery_pending', 'prepared'])).snapshot?.state,
  ).toBe('prepared');
});

test('identical histories and reordered delivery produce the same state without mutation', () => {
  const original = JSON.stringify(rows);
  const a = run(rows);
  const b = replay('demo', [...rows].reverse(), { batchSize: 2 });
  expect(a).toEqual(run(rows));
  expect(a.checkpoint).toEqual(b.checkpoint);
  expect(a.snapshot?.state).toBe('submitted');
  expect(a.recommendation).toMatch(/Independently/);
  expect(JSON.stringify(rows)).toBe(original);
  expect(run([]).status).toBe('EMPTY');
});

test('restoring a checkpoint matches full replay and detects overlap or tampering', () => {
  const cp = run(rows.slice(0, 3)).checkpoint!;
  const saved = JSON.stringify(cp);
  expect(replay('demo', rows.slice(3), { checkpoint: cp }).checkpoint).toEqual(
    run(rows).checkpoint,
  );
  expect(replay('demo', rows, { checkpoint: cp }).status).toBe('INVALID_HISTORY');
  expect(() => replay('demo', [], { checkpoint: { ...cp, ids: [] } })).toThrow();
  expect(() => replay('demo', [], { checkpoint: cp, trustedChecksum: 'other' })).toThrow();
  expect(() => replay('other', [], { checkpoint: cp })).toThrow();
  expect(JSON.stringify(cp)).toBe(saved);
});

test('detects missing prerequisites, corrupt records and snapshot differences', () => {
  const invalid = history(['created', 'approved']);
  expect(() => replay('demo', invalid, { mode: 'strict' })).toThrow(/Invalid transition/);
  expect(run(invalid).snapshot?.state).toBe('created');
  expect(run([rows[0], rows[2]]).decisions.map((d) => d.category)).toContain('GAP');
  expect(replay('demo', [{ payload: null }]).status).toBe('INVALID_HISTORY');
  const report = replay('demo', rows, {
    saved: { ...run(rows).snapshot, state: 'confirmed', hash: 'a'.repeat(64) },
  });
  expect(report.status).toBe('SNAPSHOT_MISMATCH');
  expect(report.discrepancies).toHaveLength(2);
});

test('only identical retries may coalesce', () => {
  const retry = [rows[0], ...rows];
  expect(run(retry).status).toBe('INVALID_HISTORY');
  expect(replay('demo', retry, { duplicates: 'coalesce' }).snapshot).toEqual(run(rows).snapshot);
  const conflict = { payload: { ...rows[0].payload, producer: 'different' } };
  const report = replay('demo', [...rows, conflict], { duplicates: 'coalesce' });
  expect(report.firstInvalid?.category).toBe('ID_CONFLICT');
  expect(report.evidence).toHaveLength(rows.length + 1);
  expect(report.checkpoint).toBeUndefined();
});

test('causality wins over producer clocks and receipt order', () => {
  const chain = rows
    .map(({ payload }, i) => ({
      receivedAt: at,
      payload: {
        ...payload,
        sequence: undefined,
        timestamp: i === 0 ? '2026-01-02T00:00:00Z' : at,
      },
    }))
    .reverse();
  expect(replay('demo', chain).snapshot).toEqual(run(rows).snapshot);
  const cycle = history(['created', 'prepared']);
  cycle[0].payload.previous = 'e2';
  expect(run(cycle).decisions.map((d) => d.category)).toContain('CYCLE');
  const missing = history(['created', 'prepared']);
  missing[1].payload.previous = 'absent';
  expect(run(missing).firstInvalid?.category).toBe('MISSING_PREDECESSOR');
});

test('competing confirmation and recovery preserve the last unambiguous state', () => {
  const branches: State[] = ['confirmed', 'recovery_pending'];
  const competing = branches.map((type, i) => ({
    payload: {
      ...rows[6].payload,
      id: 'alt' + i,
      sequence: 8,
      producer: 'producer' + i,
      previous: 'e7',
      type,
    },
  }));
  const report = replay('demo', [...rows, ...competing]);
  expect(report.snapshot).toEqual(run(rows).snapshot);
  expect(report.manualReview).toHaveLength(2);
  expect(report.firstInvalid?.category).toBe('COMPETING_TRANSITIONS');
  expect(replay('demo', [...rows, competing[0]]).snapshot?.state).toBe('confirmed');
});
