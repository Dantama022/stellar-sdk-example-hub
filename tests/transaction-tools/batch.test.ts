import { Asset, Keypair, Transaction } from '@stellar/stellar-sdk';
import { Batch, Intent, plan } from '../../src/transaction-tools/batch';

const source = Keypair.random().publicKey();
const destination = Keypair.random().publicKey();
const payment = {
  type: 'payment',
  destination,
  asset: Asset.native(),
  amount: '3',
} satisfies Intent;
const batch: Batch = {
  network: 'Local test network',
  source,
  sequence: '7',
  baseFee: 150,
  timeout: 30,
  operations: [payment, { ...payment, amount: '2' }],
};

test('preserves order, fee, passphrase and bounds without signing', () => {
  const result = plan(batch, 1000);
  const tx = result.transactions[0].transaction;
  expect(result.atomic).toBe(true);
  expect(tx.networkPassphrase).toBe(batch.network);
  expect(tx.operations.map((op) => op.type === 'payment' && Number(op.amount))).toEqual([3, 2]);
  expect(tx.fee).toBe('300');
  expect(tx.timeBounds?.maxTime).toBe('1030');
  expect(tx.signatures).toHaveLength(0);
  expect(tx).toBeInstanceOf(Transaction);
});

test('requires trust before credit and preserves operation sources', () => {
  const asset = new Asset('USD', source);
  const trust: Intent = { type: 'changeTrust', source: destination, asset, limit: '10' };
  const send = { ...payment, asset };
  expect(() => plan({ ...batch, operations: [send, trust] })).toThrow(/trustline/);
  const result = plan({ ...batch, operations: [trust, send] });
  expect(result.transactions[0].transaction.operations[0].source).toBe(destination);
  expect(() => plan({ ...batch, operations: [trust, trust] })).toThrow(/conflicting/);
});

test('splits at the classic operation limit or explicit dependency', () => {
  const result = plan({ ...batch, operations: Array(101).fill(payment) });
  expect(result.atomic).toBe(false);
  expect(result.transactions.map((step) => step.sequence)).toEqual(['8', '9']);
  expect(result.transactions[1].dependsOn).toBe(1);
  expect(
    plan({ ...batch, operations: [payment, { ...payment, confirmPrevious: true }] }).atomic,
  ).toBe(false);
});

test('rejects invalid inputs and known shortfalls', () => {
  for (const patch of [
    { operations: [] },
    { operations: [{ type: 'unknown' }] },
    { operations: [{ ...payment, destination: '' }] },
    { operations: [{ ...payment, amount: '0' }] },
    { source: '' },
    { baseFee: 0 },
    { timeout: 0 },
    { groupSize: 101 },
    { network: '' },
    { accounts: { [source]: { exists: true, spendableStroops: 1n } } },
  ]) {
    expect(() => plan({ ...batch, ...patch } as Batch)).toThrow();
  }
});
