import {
  Account,
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { assess } from '../../src/transaction-tools/policy';
import { readiness, Configuration } from '../../src/transaction-tools/authorization';

const [owner, other, third] = [Keypair.random(), Keypair.random(), Keypair.random()];
const source = owner.publicKey();
const destination = other.publicKey();
const payment = Operation.payment({ destination, asset: Asset.native(), amount: '1' });
const change = Operation.setOptions({ highThreshold: 2 });
function build(...ops: xdr.Operation[]) {
  const builder = new TransactionBuilder(new Account(source, '9'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  });
  ops.forEach((op) => builder.addOperation(op));
  return builder.setTimeout(60).build();
}
const single = (key: string): Configuration => ({
  thresholds: { low: 1, medium: 1, high: 1 },
  signers: [{ key, weight: 1 }],
});
const multi = {
  thresholds: { low: 1, medium: 2, high: 3 },
  signers: [
    { key: source, weight: 1 },
    { key: destination, weight: 2 },
  ],
};

afterEach(() => {
  jest.restoreAllMocks();
});

test('read-only assessment and simulation', () => {
  const tx = build(payment);
  const sign = jest.spyOn(tx, 'sign');
  const send = jest.spyOn(Horizon.Server.prototype, 'submitTransaction').mockRejectedValue(Error());
  const before = tx.toXDR();
  expect(assess(tx, { allowed: [destination] }).assessment).toBe('LOW');
  expect(readiness(tx, { [source]: single(source) }).status).toBe('NOT_READY');
  expect(tx.toXDR()).toBe(before);
  expect(sign).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('fee, count, source, recipient and operation policies are independently enforced', () => {
  const tx = build(payment, payment);
  for (const policy of [
    { maxFee: 199 },
    { maxOperations: 1 },
    { permitted: [] },
    { restricted: [destination] },
    { allowed: [] },
    { expectedSource: destination },
  ]) {
    expect(assess(tx, policy).assessment).toBe('BLOCKED');
  }
  expect(assess(tx, { maxFee: 200, review: ['payment'] }).assessment).toBe('REVIEW_REQUIRED');
});

test('sensitive operations require approval even when allowed', () => {
  const tx = build(change);
  expect(assess(tx).assessment).toBe('BLOCKED');
  expect(assess(tx, { permitted: ['setOptions'] }).warnings.join()).toContain('threshold');
  const issue = build(
    Operation.payment({ destination, asset: new Asset('USD', source), amount: '1' }),
  );
  expect(assess(issue).assessment).toBe('REVIEW_REQUIRED');
});

test('malformed or unsupported operations fail closed', () => {
  for (const tx of [undefined, {}, { operations: [{}] }, build(Operation.inflation({}))]) {
    expect(assess(tx, { permitted: ['inflation'] }).assessment).toBe('BLOCKED');
  }
});

// Only test fixtures are signed, using ephemeral keys on the Testnet passphrase.
test('verified signatures meet a single account and weighted quorum', () => {
  const tx = build(payment, change);
  tx.sign(owner);
  expect(readiness(tx, { [source]: single(source) }).status).toBe('READY');
  expect(readiness(tx, { [source]: multi }).accounts[0].remaining).toBe(2);
  tx.sign(other);
  const report = readiness(tx, { [source]: multi });
  expect(report.status).toBe('READY');
  expect(report.accounts[0].requirements.map((r) => r.level)).toEqual(['low', 'medium', 'high']);
});

test('independent operation source with incomplete or invalid configuration', () => {
  const tx = build(
    Operation.payment({
      source: destination,
      destination: source,
      asset: Asset.native(),
      amount: '2',
    }),
  );
  tx.sign(owner);
  const configs = { [source]: single(source), [destination]: single(destination) };
  expect(readiness(tx, {}).status).toBe('INDETERMINATE');
  expect(readiness(tx, configs).status).toBe('NOT_READY');
  tx.sign(other);
  expect(readiness(tx, configs).status).toBe('READY');
  configs[source].signers[0].weight = -1;
  expect(readiness(tx, configs).status).toBe('INDETERMINATE');
});

test('unknown, invalid and repeated signatures cannot supply missing weight', () => {
  const tx = build(payment);
  tx.sign(third);
  expect(readiness(tx, { [source]: multi }).status).toBe('INDETERMINATE');
  const repeated = build(payment);
  repeated.sign(owner);
  repeated.addDecoratedSignature(repeated.signatures[0]);
  expect(readiness(repeated, { [source]: multi }).accounts[0].available).toBe(1);
  const invalid = build(change);
  invalid.addDecoratedSignature(repeated.signatures[0]);
  expect(readiness(invalid, { [source]: multi }).signatures).toEqual(['INVALID']);
});
