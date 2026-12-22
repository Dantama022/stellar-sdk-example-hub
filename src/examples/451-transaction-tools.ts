import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Account,
  Asset,
  Claimant,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { assess } from '../transaction-tools/policy';
import { Batch, Intent, plan } from '../transaction-tools/batch';
import { coordinate, readiness } from '../transaction-tools/authorization';
import { Gateway, Submissions } from '../transaction-tools/submission';
import { FileStore } from '../transaction-tools/store';

const [source, recipient, issuer] = [1, 2, 3].map((n) =>
  StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n)),
);
const network = Networks.TESTNET;
const payment = {
  type: 'payment',
  destination: recipient,
  asset: Asset.native(),
  amount: '1',
} satisfies Intent;
const batch: Batch = {
  source,
  sequence: '10',
  network,
  baseFee: 100,
  timeout: 300,
  operations: [payment, { ...payment, amount: '2' }],
};

function planning() {
  const usd = new Asset('USD', issuer);
  const trust: Intent = { type: 'changeTrust', source: recipient, asset: usd, limit: '100' };
  const credit: Intent = { ...payment, asset: usd, source: issuer };
  for (const operations of [
    batch.operations,
    [trust, credit],
    [trust, { ...credit, confirmPrevious: true }],
  ]) {
    const result = plan({ ...batch, operations });
    console.log(
      result.explanation,
      result.transactions.map(({ transaction: _tx, ...step }) => step),
    );
  }
  try {
    plan({ ...batch, operations: [{ ...payment, amount: '' }] });
  } catch (error) {
    console.log('Invalid batch', (error as Error).message);
  }
}

function security() {
  const tx = plan({ ...batch, operations: [payment] }).transactions[0].transaction;
  const builder = () =>
    new TransactionBuilder(new Account(source, '10'), {
      fee: '100',
      networkPassphrase: network,
    }).setTimeout(300);
  const changes = builder()
    .addOperation(Operation.bumpSequence({ bumpTo: '15' }))
    .addOperation(Operation.payment({ ...payment, source: issuer }))
    .addOperation(Operation.setOptions({ highThreshold: 2 }))
    .build();
  const unsupported = builder()
    .addOperation(
      Operation.createClaimableBalance({
        asset: Asset.native(),
        amount: '1',
        claimants: [new Claimant(recipient)],
      }),
    )
    .build();
  for (const report of [
    assess(tx),
    assess(tx, { restricted: [recipient] }),
    assess(tx, { maxFee: 99 }),
    assess(changes, { permitted: ['bumpSequence', 'payment', 'setOptions'] }),
    assess(unsupported),
    assess(tx, { review: ['payment'] }),
  ])
    console.log(report);

  const thresholds = { low: 1, medium: 2, high: 3 };
  const signers = [
    { key: source, weight: 1 },
    { key: recipient, weight: 1 },
  ];
  console.log(
    'Unsigned, missing second account',
    readiness(changes, { [source]: { thresholds, signers } }),
  );
  // These are hypothetical identity sets, not assertions that the envelope was signed.
  console.log('Single signer', coordinate(signers.slice(0, 1), new Set([source]), 1));
  console.log('Quorum', coordinate(signers, new Set([source, recipient]), 2));
  console.log(
    'Insufficient with unknown signer',
    coordinate(signers, new Set([issuer, source]), 2),
  );
  return tx;
}

export async function run() {
  planning();
  const tx = security();
  const directory = mkdtempSync(join(tmpdir(), 'stellar-jobs-'));
  try {
    for (const scenario of ['success', 'timeout', 'temporary', 'rejected', 'restart']) {
      let attempts = 0;
      let restarted = false;
      const receipt = { hash: tx.hash().toString('hex'), successful: true };
      const gateway: Gateway = {
        network,
        endpoint: 'mock://' + scenario,
        async submit() {
          attempts++;
          if (scenario === 'temporary' && attempts === 1) throw { code: 'ECONNREFUSED' };
          if (scenario === 'timeout' || scenario === 'restart') throw { code: 'ETIMEDOUT' };
          if (scenario === 'rejected')
            throw {
              response: {
                status: 400,
                data: { extras: { result_codes: { transaction: 'tx_bad_auth' } } },
              },
            };
          return receipt;
        },
        async lookup() {
          if (!restarted && scenario === 'restart') throw { response: { status: 404 } };
          return receipt;
        },
      };
      const open = () =>
        new Submissions(new FileStore(join(directory, scenario)), gateway, {
          sleep: async () => {},
          polls: 1,
        });
      const manager = open();
      const { key } = manager.register(tx, 'mock-envelope');
      console.log(scenario, 'duplicate created?', manager.register(tx, 'mock-envelope').created);
      console.log(await manager.submit(key, tx));
      if (scenario === 'restart') {
        restarted = true;
        console.log('Recovered', await open().reconcile(key));
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
