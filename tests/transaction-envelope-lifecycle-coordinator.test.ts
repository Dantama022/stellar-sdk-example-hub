import { readFileSync } from 'fs';
import path from 'path';

import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

import { TransactionEnvelopeCoordinator } from '../src/examples/270-transaction-envelope-lifecycle-coordinator';
import { examples } from '../src/runner/catalog';

function buildUnsignedTransaction(source: Keypair, amount = '1'): Transaction {
  return new TransactionBuilder(new Account(source.publicKey(), '100'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount,
      }),
    )
    .setTimeout(300)
    .build();
}

function buildCoordinator(
  transaction: Transaction,
  signers: Keypair[],
  threshold = signers.length,
): TransactionEnvelopeCoordinator {
  return new TransactionEnvelopeCoordinator(
    transaction.toXDR(),
    Networks.TESTNET,
    signers.map((signer) => ({ publicKey: signer.publicKey(), weight: 1 })),
    threshold,
  );
}

function signEnvelope(xdr: string, signer: Keypair): string {
  const transaction = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
  transaction.sign(signer);
  return transaction.toXDR();
}

describe('ISSUE-444: transaction envelope lifecycle coordinator', () => {
  it('collects unique authorized signatures and gates submission on signer weight', async () => {
    const source = Keypair.random();
    const offlineSigner = Keypair.random();
    const transaction = buildUnsignedTransaction(source);
    const coordinator = buildCoordinator(transaction, [source, offlineSigner], 2);

    expect(coordinator.snapshot().state).toBe('prepared');
    const partiallySigned = coordinator.collectSignedEnvelope(
      signEnvelope(transaction.toXDR(), source),
    );
    expect(partiallySigned.state).toBe('partially_signed');
    expect(partiallySigned.signatureWeight).toBe(1);
    await expect(coordinator.submit(async () => ({ hash: transaction.hash().toString('hex') }))).rejects
      .toThrow(/Cannot submit envelope/);

    const ready = coordinator.collectSignedEnvelope(
      signEnvelope(partiallySigned.envelopeXdr, offlineSigner),
    );
    expect(ready.state).toBe('ready_to_submit');
    expect(ready.transactionHash).toBe(transaction.hash().toString('hex'));
    expect(ready.collectedSigners).toEqual([source.publicKey(), offlineSigner.publicKey()]);

    const submitted = await coordinator.submit(async (envelopeXdr) => {
      const submittedTransaction = TransactionBuilder.fromXDR(
        envelopeXdr,
        Networks.TESTNET,
      ) as Transaction;
      return { hash: submittedTransaction.hash().toString('hex') };
    });
    expect(submitted.state).toBe('submitted');
    expect(submitted.submissionHash).toBe(ready.transactionHash);
  });

  it('rejects altered, unauthorized, duplicate, or incomplete signing handoffs without changing state', () => {
    const source = Keypair.random();
    const approvedSigner = Keypair.random();
    const unauthorizedSigner = Keypair.random();
    const transaction = buildUnsignedTransaction(source);
    const coordinator = buildCoordinator(transaction, [source, approvedSigner], 2);

    const alteredTransaction = buildUnsignedTransaction(source, '2');
    alteredTransaction.sign(source);
    expect(() => coordinator.collectSignedEnvelope(alteredTransaction.toXDR())).toThrow(
      /transaction hash does not match/,
    );

    expect(() =>
      coordinator.collectSignedEnvelope(signEnvelope(transaction.toXDR(), unauthorizedSigner)),
    ).toThrow(/invalid or unauthorized signature/);

    const duplicateSignerEnvelope = signEnvelope(signEnvelope(transaction.toXDR(), source), source);
    expect(() => coordinator.collectSignedEnvelope(duplicateSignerEnvelope)).toThrow(
      /duplicate signer signature/,
    );

    const partial = coordinator.collectSignedEnvelope(signEnvelope(transaction.toXDR(), source));
    const envelopeWithoutPriorSigner = signEnvelope(transaction.toXDR(), approvedSigner);
    expect(() => coordinator.collectSignedEnvelope(envelopeWithoutPriorSigner)).toThrow(
      /exactly one signature/,
    );
    expect(partial.state).toBe('partially_signed');
    expect(coordinator.snapshot().collectedSigners).toEqual([source.publicKey()]);
  });

  it('marks failed broadcasts uncertain to prevent unsafe blind resubmission', async () => {
    const source = Keypair.random();
    const transaction = buildUnsignedTransaction(source);
    const coordinator = buildCoordinator(transaction, [source], 1);
    const ready = coordinator.collectSignedEnvelope(signEnvelope(transaction.toXDR(), source));
    expect(ready.state).toBe('ready_to_submit');

    await expect(
      coordinator.submit(async () => {
        throw new Error('connection lost after request');
      }),
    ).rejects.toThrow('connection lost after request');
    expect(coordinator.snapshot().state).toBe('submission_uncertain');
    await expect(coordinator.submit(async () => ({ hash: ready.transactionHash }))).rejects.toThrow(
      /Cannot submit envelope/,
    );
  });

  it('rejects invalid policies and rejects prepared envelopes with an explicit reason', () => {
    const source = Keypair.random();
    const transaction = buildUnsignedTransaction(source);

    expect(
      () =>
        new TransactionEnvelopeCoordinator(
          transaction.toXDR(),
          Networks.TESTNET,
          [{ publicKey: source.publicKey(), weight: 1 }],
          2,
        ),
    ).toThrow(/threshold exceeds/);

    const coordinator = buildCoordinator(transaction, [source]);
    const rejected = coordinator.reject('operator cancelled the signing request');
    expect(rejected.state).toBe('rejected');
    expect(rejected.rejectionReason).toBe('operator cancelled the signing request');
  });

  it('registers the runnable example and documents its command', () => {
    expect(examples['270-transaction-envelope-lifecycle-coordinator']).toBeDefined();
    expect(typeof examples['270-transaction-envelope-lifecycle-coordinator'].run).toBe('function');
    const readme = readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    expect(readme).toContain('`270-transaction-envelope-lifecycle-coordinator`');
    expect(readme).toContain('npm run run-example 270-transaction-envelope-lifecycle-coordinator');
  });
});
