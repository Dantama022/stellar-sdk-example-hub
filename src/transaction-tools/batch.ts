import { Account, Asset, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';

export type Intent = { source?: string; confirmPrevious?: boolean } & (
  | { type: 'payment'; destination: string; asset: Asset; amount: string }
  | { type: 'changeTrust'; asset: Asset; limit: string }
);

export interface Batch {
  source: string;
  sequence: string; // current ledger sequence, before the first transaction
  network: string;
  baseFee: number;
  timeout: number;
  operations: Intent[];
  groupSize?: number;
  // When supplied, trustlines is a complete list of existing classic credit lines.
  accounts?: Record<string, { exists: boolean; trustlines?: Asset[]; spendableStroops?: bigint }>;
}

function units(value: string): bigint {
  if (typeof value !== 'string' || !/^\d+(\.\d{1,7})?$/.test(value)) throw Error('Invalid amount');
  const [whole, fraction = ''] = value.split('.');
  const n = BigInt(whole + fraction.padEnd(7, '0'));
  if (n <= 0n || n > 9223372036854775807n) throw Error('Amount outside positive int64 range');
  return n;
}

export function plan(batch: Batch, now = Math.floor(Date.now() / 1000)) {
  const { source, sequence, network, baseFee, timeout, operations, groupSize = 100 } = batch;
  if (!Array.isArray(operations) || !operations.length) throw Error('Empty batch');
  if (!network?.trim() || !/^\d+$/.test(sequence) || typeof sequence !== 'string') {
    throw Error('Provide the network and current sequence');
  }
  if (!Number.isInteger(groupSize) || groupSize < 1 || groupSize > 100)
    throw Error('Invalid group size');
  if (!Number.isInteger(baseFee) || baseFee < 100 || baseFee > 0xffffffff)
    throw Error('Invalid base fee');
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isSafeInteger(timeout) ||
    timeout <= 0 ||
    !Number.isSafeInteger(now + timeout)
  )
    throw Error('Invalid time bounds');

  function check(id: string) {
    if (!id || !StrKey.isValidEd25519PublicKey(id) || batch.accounts?.[id]?.exists === false) {
      throw Error('Missing, invalid or unavailable account');
    }
  }
  check(source);
  const lines = new Map<string, bigint>();
  const debits = new Map<string, bigint>();
  function debit(id: string, amount: bigint) {
    const total = (debits.get(id) ?? 0n) + amount;
    const available = batch.accounts?.[id]?.spendableStroops;
    if (available !== undefined && total > available) throw Error('Insufficient spendable XLM');
    debits.set(id, total);
  }
  debit(source, BigInt(baseFee) * BigInt(operations.length));
  const groups: number[][] = [];
  const bodies = operations.map((op, i) => {
    if (!op || !['payment', 'changeTrust'].includes(op.type)) throw Error('Unsupported operation');
    const id = op.source ?? source;
    check(id);
    if (!(op.asset instanceof Asset)) throw Error('Missing asset');
    const asset = op.asset;
    const line = (account: string) => [account, asset.getCode(), asset.getIssuer()].join(':');
    if (!i || op.confirmPrevious || groups[groups.length - 1].length === groupSize) groups.push([]);
    groups[groups.length - 1].push(i);
    if (op.type === 'changeTrust') {
      if (asset.isNative() || id === asset.getIssuer() || lines.has(line(id))) {
        throw Error('Invalid or conflicting trustline');
      }
      lines.set(line(id), units(op.limit));
      return Operation.changeTrust({ source: op.source, asset, limit: op.limit });
    }
    check(op.destination);
    const amount = units(op.amount);
    if (asset.isNative()) debit(id, amount);
    else {
      for (const account of [id, op.destination]) {
        if (account === asset.getIssuer()) continue;
        const limit = lines.get(line(account));
        if (limit !== undefined) {
          if (account === op.destination && amount > limit)
            throw Error('Payment exceeds trustline limit');
          continue;
        }
        const known = batch.accounts?.[account]?.trustlines;
        const later = operations
          .slice(i + 1)
          .some(
            (next) =>
              next?.type === 'changeTrust' &&
              (next.source ?? source) === account &&
              next.asset instanceof Asset &&
              next.asset.equals(asset),
          );
        if (known ? !known.some((a) => a.equals(asset)) : later) {
          throw Error('Missing trustline or payment before trustline');
        }
      }
    }
    return Operation.payment({
      source: op.source,
      asset,
      destination: op.destination,
      amount: op.amount,
    });
  });

  if (BigInt(sequence) + BigInt(groups.length) > 9223372036854775807n)
    throw Error('Sequence overflow');
  const account = new Account(source, sequence);
  const transactions = groups.map((indices, index) => {
    if (baseFee * indices.length > 0xffffffff) throw Error('Transaction fee overflow');
    const builder = new TransactionBuilder(account, {
      networkPassphrase: network,
      fee: String(baseFee),
      timebounds: { minTime: now, maxTime: now + timeout },
    });
    for (const i of indices) builder.addOperation(bodies[i]);
    const transaction = builder.build();
    return {
      transaction,
      step: index + 1,
      dependsOn: index || null,
      operations: indices.map((i) => operations[i].type),
      sources: [...new Set([source, ...indices.map((i) => operations[i].source ?? source)])],
      hash: transaction.hash().toString('hex'),
      fee: transaction.fee,
      sequence: transaction.sequence,
      bounds: transaction.timeBounds,
      action:
        'Confirm prior steps, sources, balances, reserves, trustlines and expiry before signing.',
    };
  });
  return {
    transactions,
    atomic: transactions.length === 1,
    explanation:
      'A failed transaction rolls back its operations. Fees and sequence may still be consumed.' +
      (transactions.length > 1
        ? ' Separate transactions need confirmation and application recovery.'
        : ''),
  };
}
