import { Networks, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { AccountState, authorize, available } from '../../../_shared/execution';
import { parseUnits } from '../../../_shared/horizon';

export function eligibleInner(envelope: string, expectedHash: string, source: AccountState, now = Math.floor(Date.now() / 1000)): Transaction {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.toEnvelope().switch().name !== 'envelopeTypeTx') throw new Error('Only v1 classic inner transactions supported');
  if (tx.hash().toString('hex') !== expectedHash) throw new Error('Envelope hash/network mismatch');
  if (tx.source !== source.account_id || BigInt(tx.sequence) !== BigInt(source.sequence) + 1n) throw new Error('Source sequence is no longer eligible');
  if (!tx.timeBounds || BigInt(tx.timeBounds.maxTime) === 0n || BigInt(tx.timeBounds.maxTime) <= BigInt(now) || BigInt(tx.timeBounds.minTime) > BigInt(now)) throw new Error('Finite, currently valid time bounds required');
  // Intentionally restricted to same-source payments. Other operations need distinct threshold,
  // precondition and business-effect validation, especially Soroban resource fees.
  if (!tx.operations.length || tx.operations.some(op => op.type !== 'payment' || (op.source && op.source !== tx.source)) || tx.extraSigners?.length || tx.minAccountSequence || tx.minAccountSequenceAge || tx.minAccountSequenceLedgerGap || tx.ledgerBounds) throw new Error('Unsupported inner operations or preconditions');
  authorize(tx, source, 'med');
  return tx;
}

export function validatePaymentBalances(tx: Transaction, source: AccountState, reserve: bigint, feePaidBySource: bigint) {
  const totals = new Map<string, bigint>();
  for (const op of tx.operations) {
    if (op.type !== 'payment') throw new Error('Unsupported operation');
    const key = op.asset.isNative() ? 'native' : `${op.asset.getCode()}:${op.asset.getIssuer()}`;
    totals.set(key, (totals.get(key) ?? 0n) + parseUnits(op.amount));
    if (!op.asset.isNative() && op.asset.getIssuer() === source.account_id) continue;
    const balance = source.balances.find(b => b.asset_type === 'native' ? key === 'native' : `${b.asset_code}:${b.asset_issuer}` === key);
    if (!balance || (key !== 'native' && balance.is_authorized !== true)) throw new Error('Missing authorized source balance');
    const spendable = key === 'native' ? available(source, reserve) - feePaidBySource : parseUnits(balance.balance) - parseUnits(balance.selling_liabilities ?? '0');
    if (spendable < totals.get(key)!) throw new Error('Insufficient balance for original payment operations');
  }
}
