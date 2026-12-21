import { Asset, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

export interface Policy {
  version: string;
  maxFee: number; // Total stroops, not the base fee
  maxOperations: number;
  permitted: readonly string[];
  allowed?: readonly string[];
  restricted: readonly string[];
  review: readonly string[];
  expectedSource?: string;
}

export const defaults: Policy = {
  version: '1',
  maxFee: 10000,
  maxOperations: 100,
  permitted: ['payment'],
  restricted: [],
  review: [],
};

const sensitive = new Set<string>([
  'accountMerge',
  'setOptions',
  'changeTrust',
  'allowTrust',
  'setTrustLineFlags',
  'clawback',
  'clawbackClaimableBalance',
  'beginSponsoringFutureReserves',
  'endSponsoringFutureReserves',
  'revokeSponsorship',
  'revokeAccountSponsorship',
  'revokeTrustlineSponsorship',
  'revokeOfferSponsorship',
  'revokeDataSponsorship',
  'revokeClaimableBalanceSponsorship',
  'revokeLiquidityPoolSponsorship',
  'revokeSignerSponsorship',
  'liquidityPoolDeposit',
  'liquidityPoolWithdraw',
  'createAccount',
]);

export function inspect(tx: Transaction) {
  const operations = tx.operations.map((op) => {
    const source = op.source ?? tx.source;
    const destination =
      'destination' in op
        ? op.destination
        : 'trustor' in op
          ? op.trustor
          : 'sponsoredId' in op
            ? op.sponsoredId
            : 'from' in op
              ? op.from
              : op.type === 'setOptions'
                ? op.inflationDest
                : undefined;
    const amount =
      'amount' in op ? op.amount : op.type === 'createAccount' ? op.startingBalance : undefined;
    const candidate = op.type === 'changeTrust' ? op.line : 'asset' in op ? op.asset : undefined;
    const asset = candidate instanceof Asset ? candidate : undefined;
    const reasons: string[] = [];
    if (sensitive.has(op.type)) reasons.push(op.type);
    if (op.type === 'setOptions') {
      if (op.signer || op.masterWeight !== undefined) reasons.push('signer change');
      if ([op.lowThreshold, op.medThreshold, op.highThreshold].some((n) => n !== undefined)) {
        reasons.push('threshold change');
      }
    }
    if (op.type === 'payment' && asset && !asset.isNative() && asset.getIssuer() === source)
      reasons.push('asset issuance');
    return {
      type: op.type,
      source,
      destination,
      amount,
      reasons,
      asset: asset && {
        code: asset.getCode(),
        issuer: asset.isNative() ? undefined : asset.getIssuer(),
      },
    };
  });
  return {
    source: tx.source,
    sequence: tx.sequence,
    fee: tx.fee,
    operations,
    memo: { type: tx.memo.type, value: tx.memo.value },
    timeBounds: tx.timeBounds,
    ledgerBounds: tx.ledgerBounds,
    minSequence: tx.minAccountSequence,
    minAge: tx.minAccountSequenceAge,
    minGap: tx.minAccountSequenceLedgerGap,
    extraSigners: tx.extraSigners,
  };
}

export function classify(warnings: string[], violations: string[]) {
  if (violations.length) return 'BLOCKED';
  return warnings.length ? 'REVIEW_REQUIRED' : 'LOW';
}

export function assess(input: unknown, overrides: Partial<Policy> = {}) {
  const policy = { ...defaults, ...overrides };
  const warnings: string[] = [];
  const violations: string[] = [];
  const checks = ['policy', 'classic envelope'];
  let summary: ReturnType<typeof inspect> | undefined;
  try {
    if (
      !policy.version?.trim() ||
      !Number.isSafeInteger(policy.maxFee) ||
      policy.maxFee < 0 ||
      !Number.isInteger(policy.maxOperations) ||
      policy.maxOperations < 1 ||
      policy.maxOperations > 100 ||
      ![policy.permitted, policy.restricted, policy.review, policy.allowed ?? []].every(
        Array.isArray,
      )
    ) {
      violations.push('Invalid policy configuration');
    }
    if (!(input instanceof Transaction)) throw new Error();
    // Inspect the encoded operation bodies, not mutable caller-side projections.
    const tx = TransactionBuilder.fromXDR(input.toXDR(), input.networkPassphrase);
    if (!(tx instanceof Transaction)) throw new Error();
    summary = inspect(tx);
    checks.push('source', 'sequence', 'total fee', 'operation count', 'bounds');
    if (!StrKey.isValidEd25519PublicKey(tx.source) || BigInt(tx.sequence) <= 0n) {
      violations.push('Invalid or unsupported source or sequence');
    }
    if (policy.expectedSource && policy.expectedSource !== tx.source) {
      violations.push('Unexpected transaction source');
    }
    if (BigInt(tx.fee) > BigInt(policy.maxFee)) violations.push('Total fee exceeds policy');
    if (!tx.operations.length || tx.operations.length > policy.maxOperations) {
      violations.push('Invalid operation count');
    }
    const bounds = tx.timeBounds;
    if (!bounds || bounds.maxTime === '0') warnings.push('No finite expiry');
    else if (BigInt(bounds.minTime) > BigInt(bounds.maxTime))
      violations.push('Reversed time bounds');
    summary.operations.forEach((op, i) => {
      const label = '#' + (i + 1) + ' ' + op.type;
      checks.push(label + ' type, source, destination and sensitivity');
      if (!['payment', 'manageData', 'bumpSequence'].includes(op.type) && !sensitive.has(op.type)) {
        violations.push(label + ' is unsupported');
      }
      if (!policy.permitted.includes(op.type)) violations.push(label + ' is not permitted');
      if (!StrKey.isValidEd25519PublicKey(op.source))
        violations.push(label + ' unsupported source');
      if (op.source !== tx.source) warnings.push(label + ' uses a different source');
      if (
        op.type === 'payment' &&
        (!op.destination || !op.asset || !op.amount || !(Number(op.amount) > 0))
      )
        violations.push(label + ' invalid payment fields');
      if (
        op.destination &&
        (!StrKey.isValidEd25519PublicKey(op.destination) ||
          policy.restricted.includes(op.destination) ||
          (policy.allowed && !policy.allowed.includes(op.destination)))
      ) {
        violations.push(label + ' restricted or unsupported destination');
      }
      for (const reason of op.reasons) warnings.push(label + ' requires review of ' + reason);
      if (policy.review.includes(op.type)) warnings.push(label + ' requires explicit approval');
    });
  } catch {
    violations.push('Malformed policy, missing fields or unsupported envelope');
  }
  const assessment = classify(warnings, violations);
  const nextAction = {
    BLOCKED: 'Stop and resolve violations.',
    REVIEW_REQUIRED: 'Obtain approval for each warning.',
    LOW: 'Continue independent authorization checks. LOW does not establish safety.',
  }[assessment];
  return {
    assessment,
    policyVersion: policy.version,
    summary,
    checks,
    warnings,
    violations,
    requiredApprovals: [...warnings],
    nextAction,
  };
}
