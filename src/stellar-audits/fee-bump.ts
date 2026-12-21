import {
  FeeBumpTransaction,
  Keypair,
  StrKey,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

export interface FeePolicy {
  payer: string;
  baseFee: string;
  maxTotal: string;
}

function stroops(value: string) {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  )
    throw Error('Use positive int64 stroops in decimal notation');
  return BigInt(value);
}

function bid(inner: Transaction, policy: FeePolicy) {
  const count = BigInt(inner.operations.length);
  const base = stroops(policy.baseFee);
  if (!count || count > 100n || base < 100n || base * count < BigInt(inner.fee))
    throw Error('Check operation count and raise the base fee to cover the inner bid');
  const total = base * (count + 1n);
  if (total > stroops(policy.maxTotal) || total > BigInt(Number.MAX_SAFE_INTEGER))
    throw Error('Lower the fee or review the total fee limit and SDK precision');
  return total.toString();
}

export function wrap(inner: Transaction, policy: FeePolicy) {
  if (
    !(inner instanceof Transaction) ||
    inner.toEnvelope().switch().name !== 'envelopeTypeTx' ||
    !inner.networkPassphrase.trim() ||
    inner.operations.some((op) =>
      ['invokeHostFunction', 'extendFootprintTtl', 'restoreFootprint'].includes(op.type),
    )
  )
    throw Error('Provide a classic V1 transaction and explicit network');
  if (!StrKey.isValidEd25519PublicKey(policy.payer))
    throw Error('Provide a valid G-address fee payer');
  const expected = bid(inner, policy);
  const original = inner.toXDR();
  const outer = TransactionBuilder.buildFeeBumpTransaction(
    policy.payer,
    policy.baseFee,
    inner,
    inner.networkPassphrase,
  );
  if (outer.fee !== expected || outer.innerTransaction.toXDR() !== original)
    throw Error('Unexpected outer fee or modified inner envelope');
  return outer;
}

// Verify known Ed25519 identities only. No inference about account thresholds.
function signatures(tx: Transaction | FeeBumpTransaction, required: string[]) {
  const seen = new Set<string>();
  const checks = tx.signatures.map((sig) => {
    const candidates = required.filter(
      (key) =>
        StrKey.isValidEd25519PublicKey(key) &&
        Keypair.fromPublicKey(key).signatureHint().equals(sig.hint()),
    );
    const key = candidates.find(
      (id) =>
        sig.signature().length === 64 &&
        Keypair.fromPublicKey(id).verify(tx.hash(), sig.signature()),
    );
    if (!key) return { status: candidates.length ? 'INVALID' : 'UNKNOWN' };
    if (seen.has(key)) return { status: 'DUPLICATE', key };
    seen.add(key);
    return { status: 'VERIFIED', key };
  });
  const missing = required.filter((key) => !seen.has(key));
  return {
    checks,
    missing,
    complete:
      required.length > 0 &&
      !missing.length &&
      checks.every((check) => check.status === 'VERIFIED'),
  };
}

export function auditFeeBump(
  encoded: string,
  original: Transaction,
  policy: FeePolicy,
  expected?: { inner: string[]; outer: string[] },
) {
  const blocking: string[] = [];
  try {
    const outer = TransactionBuilder.fromXDR(encoded, original.networkPassphrase);
    if (!(outer instanceof FeeBumpTransaction)) throw Error();
    const inner = outer.innerTransaction;
    const payerValid =
      StrKey.isValidEd25519PublicKey(outer.feeSource) && outer.feeSource === policy.payer;
    if (!payerValid) blocking.push('Confirm the configured fee account');
    let feeValid = false;
    try {
      feeValid = bid(inner, policy) === outer.fee;
    } catch {
      /* Report separately below. */
    }
    if (!feeValid) blocking.push('Check the base bid, total fee cap and operation count');
    const matchesOriginal = inner.toXDR() === original.toXDR();
    const roundTrip = outer.toXDR() === encoded;
    if (!matchesOriginal || !roundTrip)
      blocking.push('Restore the original envelope including signatures');
    const innerValid =
      inner.toEnvelope().switch().name === 'envelopeTypeTx' &&
      inner.operations.length > 0 &&
      inner.operations.length <= 100 &&
      BigInt(inner.sequence) > 0n &&
      !inner.operations.some((op) =>
        ['invokeHostFunction', 'extendFootprintTtl', 'restoreFootprint'].includes(op.type),
      );
    if (!innerValid) blocking.push('Supply a supported classic inner transaction');
    const sources = [
      ...new Set([inner.source, ...inner.operations.map((op) => op.source ?? inner.source)]),
    ];
    const innerSignatures = signatures(inner, expected?.inner ?? sources);
    const outerSignatures = signatures(outer, expected?.outer ?? [outer.feeSource]);
    if (!innerSignatures.complete) blocking.push('Check inner signers before wrapping');
    if (!outerSignatures.complete)
      blocking.push('Obtain separate authorization from the fee payer');
    return {
      outer: {
        type: outer.toEnvelope().switch().name,
        payer: outer.feeSource,
        fee: outer.fee,
        payerValid,
        feeValid,
        signatures: outerSignatures,
      },
      inner: {
        type: inner.toEnvelope().switch().name,
        source: inner.source,
        sequence: inner.sequence,
        operationCount: inner.operations.length,
        memo: { type: inner.memo.type, value: inner.memo.value },
        bounds: inner.timeBounds,
        fee: inner.fee,
        valid: innerValid,
        signatures: innerSignatures,
      },
      matchesOriginal,
      roundTrip,
      blocking,
      next: blocking.length
        ? 'Resolve each blocker before proceeding'
        : 'Verify live thresholds, reserves and ledger conditions',
    };
  } catch {
    return {
      blocking: ['Malformed or unsupported fee-bump envelope'],
      next: 'Supply canonical fee-bump XDR and the original transaction',
    };
  }
}
