import {
  Account,
  Asset,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export type EnvelopeLifecycleState =
  | 'prepared'
  | 'partially_signed'
  | 'ready_to_submit'
  | 'submitting'
  | 'submission_uncertain'
  | 'submitted'
  | 'rejected';

export interface EnvelopeSignerPolicy {
  publicKey: string;
  weight: number;
}

export interface EnvelopeLifecycleSnapshot {
  state: EnvelopeLifecycleState;
  transactionHash: string;
  envelopeXdr: string;
  collectedSigners: string[];
  signatureWeight: number;
  threshold: number;
  submissionHash?: string;
  rejectionReason?: string;
}

export type EnvelopeSubmitter = (envelopeXdr: string) => Promise<{ hash: string }>;

interface AuthorizedSigner {
  keypair: Keypair;
  weight: number;
}

function decodeTransactionEnvelope(xdr: string, networkPassphrase: string): Transaction {
  let transaction: Transaction | FeeBumpTransaction;
  try {
    transaction = TransactionBuilder.fromXDR(xdr, networkPassphrase);
  } catch (error) {
    throw new Error(
      `Unable to decode transaction envelope: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (transaction instanceof FeeBumpTransaction) {
    throw new Error('Fee-bump envelopes are not supported by this signing coordinator');
  }

  return transaction;
}

/**
 * Coordinates a cumulative, one-signer-at-a-time envelope handoff.
 * The signer policy must reflect the account's authorization configuration.
 */
export class TransactionEnvelopeCoordinator {
  private readonly signers = new Map<string, AuthorizedSigner>();
  private transaction: Transaction;
  private lifecycleState: EnvelopeLifecycleState = 'prepared';
  private collectedSigners: string[] = [];
  private submissionHash?: string;
  private rejectionReason?: string;

  constructor(
    unsignedEnvelopeXdr: string,
    private readonly networkPassphrase: string,
    signerPolicy: EnvelopeSignerPolicy[],
    private readonly threshold: number,
  ) {
    if (!networkPassphrase) {
      throw new Error('A network passphrase is required to coordinate transaction envelopes');
    }

    if (!Number.isInteger(threshold) || threshold < 1) {
      throw new Error('The signer threshold must be a positive integer');
    }

    for (const signer of signerPolicy) {
      if (!Number.isInteger(signer.weight) || signer.weight < 1 || signer.weight > 255) {
        throw new Error(`Invalid signer weight for ${signer.publicKey}`);
      }
      if (this.signers.has(signer.publicKey)) {
        throw new Error(`Duplicate signer in policy: ${signer.publicKey}`);
      }

      let keypair: Keypair;
      try {
        keypair = Keypair.fromPublicKey(signer.publicKey);
      } catch {
        throw new Error(`Invalid public key in signer policy: ${signer.publicKey}`);
      }
      this.signers.set(signer.publicKey, { keypair, weight: signer.weight });
    }

    const availableWeight = [...this.signers.values()].reduce(
      (total, signer) => total + signer.weight,
      0,
    );
    if (this.signers.size === 0 || threshold > availableWeight) {
      throw new Error('The signer threshold exceeds the configured signer weight');
    }

    this.transaction = decodeTransactionEnvelope(unsignedEnvelopeXdr, networkPassphrase);
    if (this.transaction.signatures.length > 0) {
      throw new Error('Coordinator must be initialized with an unsigned transaction envelope');
    }
  }

  snapshot(): EnvelopeLifecycleSnapshot {
    return {
      state: this.lifecycleState,
      transactionHash: this.transaction.hash().toString('hex'),
      envelopeXdr: this.transaction.toXDR(),
      collectedSigners: [...this.collectedSigners],
      signatureWeight: this.collectedSigners.reduce(
        (total, publicKey) => total + (this.signers.get(publicKey)?.weight ?? 0),
        0,
      ),
      threshold: this.threshold,
      ...(this.submissionHash ? { submissionHash: this.submissionHash } : {}),
      ...(this.rejectionReason ? { rejectionReason: this.rejectionReason } : {}),
    };
  }

  collectSignedEnvelope(signedEnvelopeXdr: string): EnvelopeLifecycleSnapshot {
    if (this.lifecycleState !== 'prepared' && this.lifecycleState !== 'partially_signed') {
      throw new Error(`Cannot collect signatures while envelope is ${this.lifecycleState}`);
    }

    const candidate = decodeTransactionEnvelope(signedEnvelopeXdr, this.networkPassphrase);
    const expectedHash = this.transaction.hash().toString('hex');
    if (candidate.hash().toString('hex') !== expectedHash) {
      throw new Error('Signed envelope transaction hash does not match the prepared transaction');
    }

    const candidateSigners = candidate.signatures.map((signature) => {
      const signatureBytes = signature.signature();
      const hint = signature.hint();

      for (const [publicKey, authorizedSigner] of this.signers) {
        if (
          hint.equals(authorizedSigner.keypair.signatureHint()) &&
          authorizedSigner.keypair.verify(candidate.hash(), signatureBytes)
        ) {
          return publicKey;
        }
      }
      throw new Error('Envelope contains an invalid or unauthorized signature');
    });

    if (new Set(candidateSigners).size !== candidateSigners.length) {
      throw new Error('Envelope contains a duplicate signer signature');
    }

    if (candidate.signatures.length !== this.transaction.signatures.length + 1) {
      throw new Error('Each signing handoff must add exactly one signature');
    }

    if (!this.collectedSigners.every((publicKey) => candidateSigners.includes(publicKey))) {
      throw new Error('Envelope omitted a previously collected signer');
    }

    const newSigners = candidateSigners.filter(
      (publicKey) => !this.collectedSigners.includes(publicKey),
    );
    if (newSigners.length !== 1) {
      throw new Error('Signing handoff must add one new authorized signer');
    }

    this.transaction = candidate;
    this.collectedSigners = candidateSigners;
    const signatureWeight = this.collectedSigners.reduce(
      (total, publicKey) => total + (this.signers.get(publicKey)?.weight ?? 0),
      0,
    );
    this.lifecycleState =
      signatureWeight >= this.threshold ? 'ready_to_submit' : 'partially_signed';

    return this.snapshot();
  }

  reject(reason: string): EnvelopeLifecycleSnapshot {
    if (
      this.lifecycleState !== 'prepared' &&
      this.lifecycleState !== 'partially_signed' &&
      this.lifecycleState !== 'ready_to_submit' &&
      this.lifecycleState !== 'rejected'
    ) {
      throw new Error(`Cannot reject an envelope while it is ${this.lifecycleState}`);
    }
    if (!reason.trim()) {
      throw new Error('A rejection reason is required');
    }

    this.lifecycleState = 'rejected';
    this.rejectionReason = reason;
    return this.snapshot();
  }

  async submit(submitter: EnvelopeSubmitter): Promise<EnvelopeLifecycleSnapshot> {
    if (this.lifecycleState !== 'ready_to_submit') {
      throw new Error(`Cannot submit envelope while it is ${this.lifecycleState}`);
    }

    this.lifecycleState = 'submitting';
    let response: { hash: string };
    try {
      response = await submitter(this.transaction.toXDR());
    } catch (error) {
      this.lifecycleState = 'submission_uncertain';
      throw error;
    }

    const expectedHash = this.transaction.hash().toString('hex');
    if (typeof response?.hash !== 'string' || response.hash.toLowerCase() !== expectedHash) {
      this.lifecycleState = 'submission_uncertain';
      throw new Error('Submission response hash does not match the coordinated transaction');
    }

    this.submissionHash = response.hash;
    this.lifecycleState = 'submitted';
    return this.snapshot();
  }
}

function makePaymentTransaction(source: Keypair, destination: string): Transaction {
  return new TransactionBuilder(new Account(source.publicKey(), '100'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination,
        asset: Asset.native(),
        amount: '1',
      }),
    )
    .setTimeout(300)
    .build();
}

export async function run(): Promise<void> {
  const source = Keypair.random();
  const offlineSigner = Keypair.random();
  const destination = Keypair.random();
  const unsignedTransaction = makePaymentTransaction(source, destination.publicKey());

  const coordinator = new TransactionEnvelopeCoordinator(
    unsignedTransaction.toXDR(),
    Networks.TESTNET,
    [
      { publicKey: source.publicKey(), weight: 1 },
      { publicKey: offlineSigner.publicKey(), weight: 1 },
    ],
    2,
  );

  console.log(chalk.bold('Stellar Transaction Envelope Lifecycle Coordinator'));
  console.log(`Prepared hash: ${coordinator.snapshot().transactionHash}`);
  console.log('The unsigned envelope can now be transferred to an offline signing device.');

  const offlineTransaction = decodeTransactionEnvelope(
    coordinator.snapshot().envelopeXdr,
    Networks.TESTNET,
  );
  offlineTransaction.sign(source);
  const firstStage = coordinator.collectSignedEnvelope(offlineTransaction.toXDR());
  console.log(
    `After source signer: ${firstStage.state} (${firstStage.signatureWeight}/${firstStage.threshold} weight)`,
  );

  const nextOfflineTransaction = decodeTransactionEnvelope(firstStage.envelopeXdr, Networks.TESTNET);
  nextOfflineTransaction.sign(offlineSigner);
  const readyStage = coordinator.collectSignedEnvelope(nextOfflineTransaction.toXDR());
  console.log(
    `After offline signer: ${readyStage.state} (${readyStage.signatureWeight}/${readyStage.threshold} weight)`,
  );

  // In production, pass an adapter that submits the XDR to Horizon or another trusted endpoint.
  const submitted = await coordinator.submit(async (envelopeXdr) => {
    const transaction = decodeTransactionEnvelope(envelopeXdr, Networks.TESTNET);
    return { hash: transaction.hash().toString('hex') };
  });

  console.log(chalk.green(`Lifecycle complete: ${submitted.state}`));
  console.log(`Submission hash: ${submitted.submissionHash}`);
  console.log(
    chalk.gray(
      'This offline demo uses a local submission adapter; connect the adapter to Horizon to broadcast.',
    ),
  );
}
