import { FeeBumpTransaction, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { available, authorize, ExternalSigner, inspect, ledger, signUnchanged, Submitter } from '../../../_shared/execution';
import { JsonFetcher } from '../../../_shared/horizon';
import { eligibleInner, validatePaymentBalances } from './eligibility';
import { replacementFee } from './fees';
import { transactionStatus } from './status';

export interface AttemptStore {
  /** Durable atomic insert-if-absent, committed before returning true. Never automatically release on timeout. */
  claim(key: string, record: { originalHash: string; replacementHash: string; envelope: string }): Promise<boolean>;
}
export async function recover(options: {
  envelope: string; originalHash: string; source: string; payer: string; maxFee: bigint;
  acknowledgeUnknown: boolean; sign: ExternalSigner<FeeBumpTransaction>;
  attempts: AttemptStore; server: Submitter; fetcher?: JsonFetcher;
}) {
  const fetcher = options.fetcher ?? fetch;
  const before = await transactionStatus(options.originalHash, fetcher);
  if (before.state !== 'unknown' || !options.acknowledgeUnknown) throw new Error(`Recovery inappropriate: ${before.state}`);
  const [source, payer, current] = await Promise.all([inspect(options.source, fetcher), inspect(options.payer, fetcher), ledger(fetcher)]);
  const inner = eligibleInner(options.envelope, options.originalHash, source.account);
  const fees = await replacementFee(BigInt(inner.fee), inner.operations.length, options.maxFee, fetcher);
  validatePaymentBalances(inner, source.account, BigInt(current.base_reserve_in_stroops), options.source === options.payer ? fees.total : 0n);
  if (available(payer.account, BigInt(current.base_reserve_in_stroops)) < fees.total) throw new Error('Fee payer has insufficient available balance');
  const bump = TransactionBuilder.buildFeeBumpTransaction(options.payer, fees.baseFee.toString(), inner, Networks.TESTNET);
  const originalEnvelope = inner.toXDR();
  const signed = await signUnchanged(bump, options.sign);
  if (signed.innerTransaction.toXDR() !== originalEnvelope) throw new Error('Inner envelope changed');
  authorize(signed, payer.account, 'low');
  const [latest, freshSource, freshPayer, freshLedger] = await Promise.all([transactionStatus(options.originalHash, fetcher), inspect(options.source, fetcher), inspect(options.payer, fetcher), ledger(fetcher)]);
  if (latest.state !== 'unknown') throw new Error(`Original status changed: ${latest.state}`);
  eligibleInner(options.envelope, options.originalHash, freshSource.account);
  validatePaymentBalances(inner, freshSource.account, BigInt(freshLedger.base_reserve_in_stroops), options.source === options.payer ? fees.total : 0n);
  authorize(signed, freshPayer.account, 'low');
  if (fees.baseFee < BigInt(freshLedger.base_fee_in_stroops) || available(freshPayer.account, BigInt(freshLedger.base_reserve_in_stroops)) < fees.total) throw new Error('Fee payer or fee requirements changed');
  const replacementHash = signed.hash().toString('hex');
  if (!await options.attempts.claim(`testnet:${options.originalHash}`, { originalHash: options.originalHash, replacementHash, envelope: signed.toXDR() })) throw new Error('Recovery already attempted; reconcile saved hashes');
  const report = { originalHash: options.originalHash, replacementHash, payer: options.payer, originalFee: inner.fee, replacementFee: signed.fee };
  try {
    const submission = await options.server.submitTransaction(signed);
    if (submission.hash !== replacementHash) throw new Error('Unexpected submission hash');
    return { ...report, submission, finalStatus: await transactionStatus(options.originalHash, fetcher) };
  } catch (error) {
    return { ...report, submissionError: String(error), finalStatus: await transactionStatus(options.originalHash, fetcher) };
  }
}
/** Bounded polling is caller-driven: no further envelopes or fees are created here. */
export async function monitor(originalHash: string, replacementHash: string, fetcher: JsonFetcher = fetch) {
  const [original, replacement] = await Promise.all([transactionStatus(originalHash, fetcher), transactionStatus(replacementHash, fetcher)]);
  return { originalHash, replacementHash, original, replacement };
}
