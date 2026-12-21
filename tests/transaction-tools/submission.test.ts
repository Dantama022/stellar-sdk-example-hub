import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Asset, Keypair, Networks } from '@stellar/stellar-sdk';
import { plan } from '../../src/transaction-tools/batch';
import { FileStore } from '../../src/transaction-tools/store';
import { backoff, classifyError, Submissions } from '../../src/transaction-tools/submission';

const owner = Keypair.random();
const tx = plan(
  {
    source: owner.publicKey(),
    network: Networks.TESTNET,
    timeout: 60,
    baseFee: 100,
    sequence: '5',
    operations: [
      {
        type: 'payment',
        asset: Asset.native(),
        amount: '1',
        destination: Keypair.random().publicKey(),
      },
    ],
  },
  1000,
).transactions[0].transaction;
tx.sign(owner);
const receipt = { hash: tx.hash().toString('hex'), successful: true };
const submit = jest.fn();
const lookup = jest.fn();
const sleep = jest.fn(async (_ms: number) => {});
let directory: string;
function open() {
  return new Submissions(
    new FileStore(directory),
    { submit, lookup, network: Networks.TESTNET, endpoint: 'mock://local' },
    { polls: 2, retries: 2, baseMs: 10, maxMs: 15, now: () => 1001000, sleep },
  );
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'stellar-test-'));
  submit.mockReset().mockResolvedValue(receipt);
  lookup.mockReset().mockResolvedValue(receipt);
  sleep.mockClear();
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

test('one sender wins across two workers and duplicate registrations', async () => {
  const first = open();
  const { key } = first.register(tx, 'vault-ref');
  expect(open().register(tx, 'other').created).toBe(false);
  const jobs = await Promise.allSettled([first.submit(key, tx), open().submit(key, tx)]);
  expect(jobs.map((j) => j.status)).toEqual(['fulfilled', 'rejected']);
  expect(submit).toHaveBeenCalledTimes(1);
  expect((await open().reconcile(key)).status).toBe('CONFIRMED');
});

test('bounded retries use identical signed XDR and capped exponential delays', async () => {
  const manager = open();
  submit
    .mockRejectedValueOnce({ code: 'ECONNREFUSED' })
    .mockRejectedValueOnce({ response: { status: 429 } });
  const job = await manager.submit(manager.register(tx, 'ref').key, tx);
  expect(job.attempts).toBe(3);
  expect(sleep.mock.calls).toEqual([[10], [15]]);
  expect(backoff(3, 10, 100)).toBe(40);
  for (const [sent] of submit.mock.calls) expect(sent.toXDR()).toBe(tx.toXDR());
});

test('retry exhaustion enters reconciliation', async () => {
  const manager = open();
  submit.mockRejectedValue({ code: 'ECONNREFUSED' });
  lookup.mockRejectedValue({ response: { status: 404 } });
  const job = await manager.submit(manager.register(tx, 'ref').key, tx);
  expect(job.status).toBe('UNKNOWN');
  expect(job.attempts).toBe(3);
});

test('timeout with missing history can be resolved after restart without resending', async () => {
  const manager = open();
  const { key } = manager.register(tx, 'ref');
  submit.mockRejectedValue({ code: 'ETIMEDOUT' });
  lookup.mockRejectedValue({ response: { status: 404 } });
  expect((await manager.submit(key, tx)).status).toBe('UNKNOWN');
  lookup.mockResolvedValue(receipt);
  expect((await open().reconcile(key)).status).toBe('CONFIRMED');
  expect(submit).toHaveBeenCalledTimes(1);
});

test('rejection is terminal, ambiguous failures require lookup', async () => {
  const manager = open();
  submit.mockRejectedValue({
    response: { status: 400, data: { extras: { result_codes: { transaction: 'tx_bad_auth' } } } },
  });
  expect((await manager.submit(manager.register(tx, 'ref').key, tx)).status).toBe('FAILED');
  expect(lookup).not.toHaveBeenCalled();
  expect(classifyError({ response: { status: 503 } })).toBe('SERVICE_ERROR');
  expect(classifyError({ code: 'ECONNRESET' })).toBe('INTERRUPTED');
  expect(classifyError({})).toBe('AMBIGUOUS');
});
