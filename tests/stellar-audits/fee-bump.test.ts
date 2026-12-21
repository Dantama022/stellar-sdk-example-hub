import { Keypair } from '@stellar/stellar-sdk';
import { payment, policy, account, payer } from '../../src/examples/455-stellar-audits';
import { wrap, auditFeeBump } from '../../src/stellar-audits/fee-bump';

test('preserves a classic payment, including empty signatures, through XDR', () => {
  const tx = payment();
  const before = tx.toXDR();
  const bump = wrap(tx, policy);
  const report = auditFeeBump(bump.toXDR(), tx, policy);
  expect(tx.toXDR()).toBe(before);
  expect(report).toMatchObject({
    roundTrip: true,
    matchesOriginal: true,
    inner: {
      source: account,
      sequence: '10',
      operationCount: 1,
      fee: '100',
      signatures: { missing: [account] },
    },
    outer: { payer, fee: '400', signatures: { missing: [payer] } },
  });
  expect(bump.signatures).toHaveLength(0);
});

test('independent layer verification with ephemeral Testnet fixture keys', () => {
  const owner = Keypair.random();
  const sponsor = Keypair.random();
  const tx = payment(owner.publicKey());
  tx.sign(owner);
  const config = { ...policy, payer: sponsor.publicKey() };
  const outer = wrap(tx, config);
  const inspect = () => auditFeeBump(outer.toXDR(), tx, config);
  expect(inspect().inner?.signatures.complete).toBe(true);
  expect(inspect().outer?.signatures.complete).toBe(false);
  outer.sign(sponsor);
  expect(inspect().blocking).toEqual([]);
  const wrong = wrap(tx, { ...config, baseFee: '250' });
  wrong.addDecoratedSignature(outer.signatures[0]);
  expect(
    auditFeeBump(wrong.toXDR(), tx, { ...config, baseFee: '250' }).outer?.signatures.checks[0]
      .status,
  ).toBe('INVALID');
});

test('rejects bad fees, missing payer, malformed and non-fee-bump input', () => {
  const tx = payment();
  for (const baseFee of ['0', '50', '3.2', '-1', '1001'])
    expect(() => wrap(tx, { ...policy, baseFee })).toThrow();
  expect(() => wrap(tx, { ...policy, payer: '' })).toThrow();
  for (const raw of ['?', tx.toXDR()])
    expect(auditFeeBump(raw, tx, policy).blocking.length).toBeGreaterThan(0);
  const raw = wrap(tx, policy).toXDR();
  expect(auditFeeBump(raw, payment(account, 1, '2'), policy).matchesOriginal).toBe(false);
  expect(auditFeeBump(raw, tx, { ...policy, payer: account, maxTotal: '100' }).outer).toMatchObject(
    { payerValid: false, feeValid: false },
  );
});
