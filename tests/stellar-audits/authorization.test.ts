import {
  account,
  payer,
  other,
  snapshot,
  observation,
  base,
  network,
} from '../../src/examples/455-stellar-audits';
import { simulate, normalize } from '../../src/stellar-audits/impact';
import { auditDrift, draft, approve, observe } from '../../src/stellar-audits/drift';

test('combines signer and threshold changes without touching the original', () => {
  const before = JSON.stringify(snapshot);
  const impact = simulate(
    snapshot,
    {
      master: 0,
      update: [{ key: payer, weight: 2 }],
      add: [{ key: other, weight: 1 }],
      thresholds: { low: 1, medium: 2, high: 3 },
    },
    [[payer], [payer, other], [account]],
  );
  expect(impact.scenarios.slice(0, 3).map((s) => s.meets)).toEqual([
    ['low', 'medium'],
    ['low', 'medium', 'high'],
    [],
  ]);
  expect(impact.thresholds[2]).toMatchObject({
    viable: true,
    externalRequired: true,
    retainedEnough: false,
  });
  expect(impact.changes.modified).toHaveLength(1);
  expect(impact.changes.added).toHaveLength(1);
  expect(JSON.stringify(snapshot)).toBe(before);
});

test('reports signer removal, weakened control and deadlock', () => {
  const loss = simulate(snapshot, { remove: [payer] });
  expect(loss.assessment).toBe('BLOCKED');
  expect(loss.changes.removed[0].key).toBe(payer);
  expect(simulate(snapshot, { thresholds: { high: 1 } }).assessment).toBe('REVIEW');
  expect(
    simulate(snapshot, { master: 0, remove: [payer] }).thresholds.every((t) => !t.viable),
  ).toBe(true);
  expect(simulate(snapshot, {}, [], { minimum: { low: 2 } }).assessment).toBe('REVIEW');
});

test('rejects invalid, repeated or conflicting signer identities and invalid thresholds', () => {
  for (const key of [payer, account, 'bad'])
    expect(() => simulate(snapshot, { add: [{ key, weight: 1 }] })).toThrow();
  expect(() => simulate(snapshot, {}, [[payer, payer]])).toThrow();
  expect(() => simulate(snapshot, { thresholds: { low: 256 } })).toThrow();
  expect(() =>
    normalize({ ...snapshot, signers: [...snapshot.signers, ...snapshot.signers] }),
  ).toThrow();
});

test('normalizes signer order and detects several kinds of drift', () => {
  const next = simulate(snapshot, { add: [{ key: other, weight: 1 }] }).after;
  const reversed = { ...next, signers: [...next.signers].reverse() };
  expect(auditDrift({ ...base, snapshot: next }, observation(reversed)).classification).toBe(
    'NO_DRIFT',
  );
  expect(auditDrift(base, observation(next)).classification).toBe('HIGH_RISK');
  expect(auditDrift(base, observation(next), { added: 'MEDIUM_RISK' }).classification).toBe(
    'MEDIUM_RISK',
  );
  expect(
    auditDrift(base, observation(simulate(snapshot, { remove: [payer] }).after)).classification,
  ).toBe('CRITICAL_RISK');
  const flags = { ...snapshot.flags, auth_required: true };
  expect(auditDrift(base, observation({ ...snapshot, flags })).classification).toBe('LOW_RISK');
  const changed = simulate(snapshot, {
    master: 0,
    update: [{ key: payer, weight: 2 }],
    thresholds: { medium: 1 },
  }).after;
  const report = auditDrift(base, observation({ ...changed, flags }));
  expect(report.impact?.changes).toMatchObject({
    master: { before: 1, after: 0 },
    modified: [{ key: payer }],
    thresholds: [{ level: 'medium' }],
    flags: [{ flag: 'auth_required' }],
  });
});

test('incomplete observations and network failures cannot imply removal', async () => {
  const unavailable = await observe(account, network, async () => {
    throw Error('offline');
  });
  expect(auditDrift(base, unavailable).classification).toBe('INDETERMINATE');
  expect(auditDrift(base, observation()).classification).toBe('INDETERMINATE');
  expect(auditDrift(base, { ...observation(snapshot), network: 'other' }).classification).toBe(
    'INDETERMINATE',
  );
  expect(() => auditDrift({ ...base, version: 0 }, observation(snapshot))).toThrow();
});

test('approval requires a reason and preserves the previous version', () => {
  const current = observation(simulate(snapshot, { add: [{ key: other, weight: 1 }] }).after);
  const history = [base];
  const proposal = draft(base, current, 'Recovery key', current.observedAt);
  expect(() => draft(base, current, '', current.observedAt)).toThrow();
  expect(() => approve(history, proposal, false)).toThrow();
  const versions = approve(history, proposal, true);
  expect(versions.map((v) => v.version)).toEqual([1, 2]);
  expect(versions[0]).toEqual(base);
  expect(history).toHaveLength(1);
  expect(() => approve(versions, proposal, true)).toThrow();
});
