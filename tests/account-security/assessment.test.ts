import {
  account,
  primary,
  b1,
  b2,
  newKey,
  sample,
  profile,
  policy,
  scenarios,
} from '../../src/examples/459-account-security';
import { posture } from '../../src/account-security/posture';
import { recover } from '../../src/account-security/recovery';
import { incident } from '../../src/account-security/incident';
import { assess, format } from '../../src/account-security/report';

test('deterministic weighted evidence and empty balances', () => {
  const result = posture(sample, profile);
  expect(result).toEqual(posture(sample, profile));
  expect(result).toMatchObject({ classification: 'STRONG', score: 100 });
  const custom = posture(
    { ...sample, homeDomain: null },
    { ...profile, settings: { metadata: { weight: 30 } } },
  );
  expect(custom).toMatchObject({
    earned: 90,
    possible: 120,
    score: 75,
    classification: 'ACCEPTABLE',
  });
  expect(custom.evidence.find((c) => c.id === 'metadata')?.result).toBe('WARNING');
});

test('missing evidence cannot pass and critical failures override scores', () => {
  expect(posture({ ...sample, flags: undefined }, profile)).toMatchObject({
    classification: 'INDETERMINATE',
    score: null,
  });
  const weak = { ...sample, thresholds: { low: 1, medium: 2, high: 10 } };
  expect(posture(weak, { ...profile, settings: { feasible: { weight: 1 } } })).toMatchObject({
    classification: 'CRITICAL',
    score: 98,
  });
  expect(() => posture(sample, { ...profile, maxShare: 0 })).toThrow();
  expect(() => posture(sample, { ...profile, settings: { count: { weight: -1 } } })).toThrow();
});

test('flags, trustlines, metadata and sponsorship produce separate findings', () => {
  const result = posture(
    {
      ...sample,
      balances: [{ asset: 'USD', balance: '1', authorized: false }],
      sponsorship: { sponsored: 1, sponsoring: 3 },
    },
    { ...profile, flags: { auth_required: true }, requiredData: ['missing'] },
  );
  expect(result.evidence.filter((c) => c.result !== 'PASS').map((c) => c.id)).toEqual([
    'flags',
    'trustlines',
    'sponsorship',
    'metadata',
  ]);
});

test('single and multiple losses, backup quorum and a compromise', () => {
  expect(recover(sample, policy, scenarios[0])).toMatchObject({
    remainingWeight: 3,
    status: 'RECOVERY_READY',
  });
  expect(recover(sample, policy, scenarios[1])).toMatchObject({
    remainingWeight: 1,
    status: 'RECOVERY_BLOCKED',
  });
  expect(recover(sample, policy, scenarios[2]).status).toBe('RECOVERY_REVIEW_REQUIRED');
  expect(recover(sample, policy, scenarios[4]).status).toBe('RECOVERY_BLOCKED');
  expect(recover(sample, policy, { kind: 'loss', affected: [primary, b1] }).status).toBe(
    'LIMITED_RECOVERY',
  );
});

test('current high threshold applies before a replacement can contribute', () => {
  const strict = { ...sample, thresholds: { low: 1, medium: 2, high: 4 } };
  expect(recover(strict, policy, scenarios[7])).toMatchObject({
    replacementFeasible: false,
    status: 'RECOVERY_BLOCKED',
  });
  expect(recover(sample, policy, scenarios[7]).replacementFeasible).toBe(true);
  expect(
    recover({ ...sample, master: 2 }, { ...policy, master: 2 }, scenarios[6]).remainingWeight,
  ).toBe(4);
  expect(recover({ ...sample, signers: undefined }, policy, scenarios[3]).status).toBe(
    'INDETERMINATE',
  );
});

test('invalid signer identities, roles and duplicate policy entries are rejected', () => {
  for (const patch of [
    { account: newKey },
    { backups: [primary, b2] },
    { primary: ['bad'] },
    { minimum: 0 },
    { signers: [...policy.signers, policy.signers[0]] },
  ])
    expect(() => recover(sample, { ...policy, ...patch }, scenarios[0])).toThrow();
});

test('incident severity distinguishes potential control from missing history', () => {
  expect(incident(sample, profile).severity).toBe('Informational');
  expect(incident({ ...sample, master: 2 }, profile).severity).toBe('Critical');
  expect(
    incident({ ...sample, thresholds: { low: 1, medium: 1, high: 1 } }, profile).severity,
  ).toBe('High');
  expect(incident(sample, profile).verify.join()).toContain('History incomplete');
});

test('report is read-only and supports console and JSON formats', () => {
  const before = JSON.stringify(sample);
  const report = assess(sample, profile, policy, scenarios);
  expect(JSON.parse(format(report, true))).toMatchObject({
    incident: { account, actionsPerformed: [] },
    posture: { score: 100 },
  });
  expect(format(report)).toContain('STRONG');
  expect(JSON.stringify(sample)).toEqual(before);
});
