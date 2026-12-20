/**
 * Example 321: Stellar Transaction Fee-Bump Construction and Nested Envelope Integrity Auditor
 *
 * Demonstrates how to construct, inspect, validate, and audit Stellar fee-bump
 * transactions (CAP-15) while keeping inner transaction authorization, outer
 * fee-bump authorization, structural integrity, and cryptographic verification
 * strictly separate.
 *
 * Security & safety guarantees:
 * - Read-only / offline-safe: never signs automatically or submits to any network.
 * - Uses only installed `@stellar/stellar-sdk` APIs (`TransactionBuilder`, `FeeBumpTransaction`,
 *   `Transaction`, `Keypair`, `StrKey`, `xdr`).
 * - Never assumes the fee-payer account equals the inner transaction source account.
 * - Never treats valid inner signatures as authorization for the outer fee-bump envelope.
 * - Structural validity is never presented as proof of ledger acceptance.
 */
import {
  Account,
  Asset,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export const STROOPS_PER_XLM = 10_000_000n;
export const DEFAULT_BASE_FEE_STROOPS = BigInt(BASE_FEE);

export interface FeeBumpConstructionInput {
  /** Existing inner Transaction instance or base64 XDR string. */
  innerTransaction: Transaction | string;
  /** Explicit fee-paying account public key (G... or M...). */
  feeSource: string;
  /** Maximum total fee in stroops for the outer fee-bump transaction. */
  maxFeeStroops: string | number | bigint;
  /** Network passphrase (e.g. Networks.TESTNET). */
  networkPassphrase: string;
  /** Optional minimum protocol base fee per operation (defaults to BASE_FEE = 100 stroops). */
  baseFeeStroops?: bigint;
}

export interface FeeBumpConstructionResult {
  feeBumpTransaction: FeeBumpTransaction;
  envelopeXdr: string;
  outerHash: string;
  innerHash: string;
  signed: false;
  submitted: false;
}

export interface DecoratedSignatureSummary {
  index: number;
  hintHex: string;
  signatureLengthBytes: number;
  signatureBase64: string;
}

export interface InnerEnvelopeDetails {
  envelopeType: string;
  hash: string;
  source: string;
  sequence: string;
  feeStroops: string;
  feeXlm: string;
  operationCount: number;
  operationTypes: string[];
  memo: {
    type: string;
    value: string | null;
  };
  timeBounds: {
    minTime: string;
    maxTime: string;
  } | null;
  signatures: DecoratedSignatureSummary[];
  envelopeXdr: string;
}

export interface NestedFeeBumpInspection {
  outerEnvelopeType: string;
  outerHash: string;
  feeSource: string;
  outerFeeStroops: string;
  outerFeeXlm: string;
  outerSignatures: DecoratedSignatureSummary[];
  feeSourceMatchesInnerSource: boolean;
  inner: InnerEnvelopeDetails;
  outerEnvelopeXdr: string;
}

export interface FeeValidationPolicy {
  /** Maximum outer fee (stroops) permitted by the application policy. */
  maxAllowedFeeStroops: bigint;
  /** Optional warning threshold (stroops) above which a review warning is emitted. */
  warnFeeStroops?: bigint;
  /** Protocol base fee per operation in stroops (default 100). */
  baseFeeStroops?: bigint;
  /** Optional expected fee-payer account to verify consistency. */
  expectedFeeSource?: string;
}

export interface FeeAndAccountValidationReport {
  valid: boolean;
  feeSourceValid: boolean;
  feeSource: string;
  feeSourceMatchesInnerSource: boolean;
  outerFeeStroops: string;
  outerFeeXlm: string;
  innerFeeStroops: string;
  innerFeeXlm: string;
  protocolMinimumOuterFeeStroops: string;
  effectiveOuterFeeCoversInnerBid: boolean;
  withinPolicyLimit: boolean;
  blockingIssues: string[];
  warnings: string[];
  reserveImplications: string[];
}

export interface SignatureVerificationDetail {
  index: number;
  hintHex: string;
  matchedSigner: string | null;
  cryptographicallyValid: boolean | null;
  status: 'valid' | 'invalid' | 'unknown_signer';
  reason: string;
}

export interface LayerSignatureAudit {
  layer: 'inner' | 'outer';
  signatureCount: number;
  verifiedCount: number;
  invalidCount: number;
  unknownSignerCount: number;
  missingExpectedSigners: string[];
  hasAtLeastOneValidSignature: boolean;
  allExpectedSignersPresentAndValid: boolean;
  details: SignatureVerificationDetail[];
}

export interface FeeBumpSignatureAuditReport {
  inner: LayerSignatureAudit;
  outer: LayerSignatureAudit;
  authorizationBoundaryNotes: string[];
  blockingIssues: string[];
  warnings: string[];
}

export interface RoundTripFieldDiff {
  field: string;
  original: string;
  decoded: string;
}

export interface NestedEnvelopeRoundTripReport {
  structuralIntegrityValid: boolean;
  outerEnvelopeTypePreserved: boolean;
  outerHashPreserved: boolean;
  innerHashPreserved: boolean;
  innerOperationsPreserved: boolean;
  innerParametersPreserved: boolean;
  originalOuterHash: string;
  decodedOuterHash: string;
  originalInnerHash: string;
  decodedInnerHash: string;
  differences: RoundTripFieldDiff[];
  note: string;
}

export interface FeeBumpPreSubmissionAssessment {
  readyForSubmission: boolean;
  feePayerStatus: 'valid' | 'invalid';
  outerFeeStatus: 'valid' | 'warning' | 'invalid';
  innerTransactionStatus: 'valid' | 'invalid';
  innerSignatureStatus: 'verified' | 'incomplete' | 'invalid';
  outerSignatureStatus: 'verified' | 'missing' | 'invalid';
  nestedEnvelopeIntegrityStatus: 'intact' | 'corrupted';
  inspection: NestedFeeBumpInspection;
  feeValidation: FeeAndAccountValidationReport;
  signatureAudit: FeeBumpSignatureAuditReport;
  roundTripIntegrity: NestedEnvelopeRoundTripReport;
  blockingIssues: string[];
  warnings: string[];
  recommendedActions: string[];
  disclaimer: string;
}

export function formatStroopsToXlm(stroops: bigint | string): string {
  const value = typeof stroops === 'bigint' ? stroops : BigInt(stroops);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac} XLM`;
}

function isValidStellarAccountAddress(address: string): boolean {
  if (!address || typeof address !== 'string') return false;
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidMed25519PublicKey(address);
}

function parseStrictPositiveStroops(value: string | number | bigint, label: string): bigint {
  if (typeof value === 'bigint') {
    if (value <= 0n) throw new Error(`${label} must be a positive integer in stroops`);
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${label} must be a positive safe integer in stroops`);
    }
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${label} must be an unsigned integer stroop string, received "${value}"`);
  }
  const parsed = BigInt(trimmed);
  if (parsed <= 0n) {
    throw new Error(`${label} must be greater than 0 stroops`);
  }
  return parsed;
}

function resolveInnerTransaction(
  input: Transaction | string,
  networkPassphrase: string,
): Transaction {
  if (typeof input !== 'string') {
    if (input instanceof FeeBumpTransaction) {
      throw new Error(
        'Unsupported inner envelope: a FeeBumpTransaction cannot wrap another FeeBumpTransaction',
      );
    }
    return input;
  }

  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(input, networkPassphrase);
  } catch (err) {
    throw new Error(
      `Failed to decode inner transaction XDR: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (parsed instanceof FeeBumpTransaction) {
    throw new Error(
      'Unsupported inner envelope: a FeeBumpTransaction cannot wrap another FeeBumpTransaction',
    );
  }
  return parsed;
}

function summarizeSignatures(
  signatures: readonly xdr.DecoratedSignature[],
): DecoratedSignatureSummary[] {
  return signatures.map((sig, index) => ({
    index,
    hintHex: Buffer.from(sig.hint()).toString('hex'),
    signatureLengthBytes: sig.signature().length,
    signatureBase64: Buffer.from(sig.signature()).toString('base64'),
  }));
}

function formatMemo(memo: Memo): { type: string; value: string | null } {
  if (memo.type === 'none') {
    return { type: 'none', value: null };
  }
  if (memo.value instanceof Buffer || memo.value instanceof Uint8Array) {
    return {
      type: memo.type,
      value:
        memo.type === 'text'
          ? Buffer.from(memo.value).toString('utf8')
          : Buffer.from(memo.value).toString('hex'),
    };
  }
  return { type: memo.type, value: memo.value === null ? null : String(memo.value) };
}

/**
 * 1. Construct a fee-bump transaction envelope around an existing inner transaction
 * using `TransactionBuilder.buildFeeBumpTransaction`. Does NOT sign or submit.
 */
export function constructFeeBumpTransaction(
  input: FeeBumpConstructionInput,
): FeeBumpConstructionResult {
  if (!input.networkPassphrase?.trim()) {
    throw new Error('A non-empty networkPassphrase is required');
  }
  if (!isValidStellarAccountAddress(input.feeSource)) {
    throw new Error(`Invalid fee-paying account address: "${input.feeSource}"`);
  }

  const innerTx = resolveInnerTransaction(input.innerTransaction, input.networkPassphrase);
  if (innerTx.operations.length === 0) {
    throw new Error('Inner transaction must contain at least one operation');
  }

  const maxFee = parseStrictPositiveStroops(input.maxFeeStroops, 'maxFeeStroops');
  const baseFee = input.baseFeeStroops ?? DEFAULT_BASE_FEE_STROOPS;
  const protocolFloor = BigInt(innerTx.operations.length + 1) * baseFee;
  const innerFee = BigInt(innerTx.fee);
  const minimumRequired = protocolFloor > innerFee ? protocolFloor : innerFee;

  if (maxFee < minimumRequired) {
    throw new Error(
      `Outer maxFee (${maxFee.toString()} stroops) is below the required minimum (${minimumRequired.toString()} stroops = max((innerOps + 1) * baseFee, innerFee))`,
    );
  }

  // TransactionBuilder.buildFeeBumpTransaction accepts per-op fee or total fee depending on SDK;
  // in @stellar/stellar-sdk v13, the second argument is the per-operation max fee (fee per op
  // multiplied internally by innerOps + 1). Pass ceil(maxFee / (innerOps + 1)) or verify exact
  // resulting fee so callers get a deterministic, protocol-compliant FeeBumpTransaction.
  const opCountPlusOne = BigInt(innerTx.operations.length + 1);
  const perOpFee = (maxFee + opCountPlusOne - 1n) / opCountPlusOne;

  const feeBumpTransaction = TransactionBuilder.buildFeeBumpTransaction(
    input.feeSource,
    perOpFee.toString(),
    innerTx,
    input.networkPassphrase,
  );

  return {
    feeBumpTransaction,
    envelopeXdr: feeBumpTransaction.toXDR(),
    outerHash: feeBumpTransaction.hash().toString('hex'),
    innerHash: feeBumpTransaction.innerTransaction.hash().toString('hex'),
    signed: false,
    submitted: false,
  };
}

/**
 * Decode a base64 XDR string strictly as a `FeeBumpTransaction`, rejecting
 * non-fee-bump or malformed envelopes.
 */
export function decodeFeeBumpEnvelope(
  envelopeXdr: string,
  networkPassphrase: string,
): FeeBumpTransaction {
  if (!envelopeXdr || typeof envelopeXdr !== 'string' || !envelopeXdr.trim()) {
    throw new Error('Fee-bump envelope XDR must be a non-empty base64 string');
  }

  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
  } catch (err) {
    throw new Error(
      `Malformed transaction envelope XDR: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!(parsed instanceof FeeBumpTransaction)) {
    throw new Error(
      `Unsupported envelope type: expected ENVELOPE_TYPE_TX_FEE_BUMP, got standard transaction (${parsed.toEnvelope().switch().name})`,
    );
  }

  return parsed;
}

/**
 * 2. Inspect both outer fee-bump and nested inner transaction envelope layers.
 */
export function inspectFeeBumpEnvelope(
  feeBumpOrXdr: FeeBumpTransaction | string,
  networkPassphrase: string,
): NestedFeeBumpInspection {
  const feeBump =
    typeof feeBumpOrXdr === 'string'
      ? decodeFeeBumpEnvelope(feeBumpOrXdr, networkPassphrase)
      : feeBumpOrXdr;

  const outerEnvelope = feeBump.toEnvelope();
  const innerTx = feeBump.innerTransaction;
  const innerEnvelope = innerTx.toEnvelope();

  const innerDetails: InnerEnvelopeDetails = {
    envelopeType: innerEnvelope.switch().name,
    hash: innerTx.hash().toString('hex'),
    source: innerTx.source,
    sequence: innerTx.sequence,
    feeStroops: innerTx.fee,
    feeXlm: formatStroopsToXlm(innerTx.fee),
    operationCount: innerTx.operations.length,
    operationTypes: innerTx.operations.map((op) => op.type),
    memo: formatMemo(innerTx.memo),
    timeBounds: innerTx.timeBounds
      ? {
          minTime: String(innerTx.timeBounds.minTime),
          maxTime: String(innerTx.timeBounds.maxTime),
        }
      : null,
    signatures: summarizeSignatures(innerTx.signatures),
    envelopeXdr: innerTx.toXDR(),
  };

  return {
    outerEnvelopeType: outerEnvelope.switch().name,
    outerHash: feeBump.hash().toString('hex'),
    feeSource: feeBump.feeSource,
    outerFeeStroops: feeBump.fee,
    outerFeeXlm: formatStroopsToXlm(feeBump.fee),
    outerSignatures: summarizeSignatures(feeBump.signatures),
    feeSourceMatchesInnerSource: feeBump.feeSource === innerTx.source,
    inner: innerDetails,
    outerEnvelopeXdr: feeBump.toXDR(),
  };
}

/**
 * 3. Validate fee-payer account configuration, outer vs inner fee bids,
 * protocol minimums, and application fee limits.
 */
export function validateFeeBumpConfiguration(
  feeBump: FeeBumpTransaction,
  policy: FeeValidationPolicy,
): FeeAndAccountValidationReport {
  const blockingIssues: string[] = [];
  const warnings: string[] = [];

  const innerTx = feeBump.innerTransaction;
  const feeSourceValid = isValidStellarAccountAddress(feeBump.feeSource);
  if (!feeSourceValid) {
    blockingIssues.push(`Outer feeSource "${feeBump.feeSource}" is not a valid Stellar public key`);
  }

  if (policy.expectedFeeSource && feeBump.feeSource !== policy.expectedFeeSource) {
    blockingIssues.push(
      `Outer feeSource (${feeBump.feeSource}) does not match expected fee payer (${policy.expectedFeeSource})`,
    );
  }

  const baseFee = policy.baseFeeStroops ?? DEFAULT_BASE_FEE_STROOPS;
  const outerFee = BigInt(feeBump.fee);
  const innerFee = BigInt(innerTx.fee);
  const protocolFloor = BigInt(innerTx.operations.length + 1) * baseFee;
  const protocolMinimum = protocolFloor > innerFee ? protocolFloor : innerFee;

  if (outerFee <= 0n) {
    blockingIssues.push('Outer fee-bump fee must be greater than 0 stroops');
  }
  if (outerFee < protocolMinimum) {
    blockingIssues.push(
      `Outer fee (${outerFee.toString()} stroops) is below protocol minimum (${protocolMinimum.toString()} stroops)`,
    );
  }

  const effectiveOuterFeeCoversInnerBid = outerFee >= innerFee;
  if (!effectiveOuterFeeCoversInnerBid) {
    blockingIssues.push(
      `Outer fee (${outerFee.toString()} stroops) is lower than inner transaction fee bid (${innerFee.toString()} stroops)`,
    );
  }

  const withinPolicyLimit = outerFee <= policy.maxAllowedFeeStroops;
  if (!withinPolicyLimit) {
    blockingIssues.push(
      `Outer fee (${outerFee.toString()} stroops / ${formatStroopsToXlm(outerFee)}) exceeds policy limit (${policy.maxAllowedFeeStroops.toString()} stroops / ${formatStroopsToXlm(policy.maxAllowedFeeStroops)})`,
    );
  } else if (policy.warnFeeStroops !== undefined && outerFee > policy.warnFeeStroops) {
    warnings.push(
      `Outer fee (${formatStroopsToXlm(outerFee)}) exceeds warning threshold (${formatStroopsToXlm(policy.warnFeeStroops)})`,
    );
  }

  const feeSourceMatchesInnerSource = feeBump.feeSource === innerTx.source;
  const reserveImplications = [
    `The outer feeSource (${feeBump.feeSource}) — not the inner source account (${innerTx.source}) — is charged up to ${formatStroopsToXlm(outerFee)} when the fee-bump executes.`,
    'Ensure the fee-payer account holds enough spendable XLM above its base reserve and selling liabilities to cover the outer max fee.',
    `The inner transaction fee bid (${formatStroopsToXlm(innerFee)}) is superseded by the outer fee-bump max fee (${formatStroopsToXlm(outerFee)}) and is not charged separately.`,
  ];

  return {
    valid: blockingIssues.length === 0,
    feeSourceValid,
    feeSource: feeBump.feeSource,
    feeSourceMatchesInnerSource,
    outerFeeStroops: feeBump.fee,
    outerFeeXlm: formatStroopsToXlm(outerFee),
    innerFeeStroops: innerTx.fee,
    innerFeeXlm: formatStroopsToXlm(innerFee),
    protocolMinimumOuterFeeStroops: protocolMinimum.toString(),
    effectiveOuterFeeCoversInnerBid,
    withinPolicyLimit,
    blockingIssues,
    warnings,
    reserveImplications,
  };
}

function auditLayerSignatures(
  layer: 'inner' | 'outer',
  txHash: Buffer,
  signatures: readonly xdr.DecoratedSignature[],
  expectedSigners: readonly string[],
): LayerSignatureAudit {
  const candidates = expectedSigners
    .filter((pk) => StrKey.isValidEd25519PublicKey(pk))
    .map((pk) => {
      const kp = Keypair.fromPublicKey(pk);
      return {
        publicKey: pk,
        keypair: kp,
        hintHex: Buffer.from(kp.signatureHint()).toString('hex'),
      };
    });

  const verifiedSigners = new Set<string>();
  const details: SignatureVerificationDetail[] = signatures.map((sig, index) => {
    const hintHex = Buffer.from(sig.hint()).toString('hex');
    const rawSig = Buffer.from(sig.signature());

    const hintMatches = candidates.filter((c) => c.hintHex === hintHex);
    if (hintMatches.length === 0) {
      return {
        index,
        hintHex,
        matchedSigner: null,
        cryptographicallyValid: null,
        status: 'unknown_signer',
        reason: `No expected ${layer} signer matches signature hint ${hintHex}`,
      };
    }

    for (const candidate of hintMatches) {
      let ok = false;
      try {
        ok = candidate.keypair.verify(txHash, rawSig);
      } catch {
        ok = false;
      }
      if (ok) {
        verifiedSigners.add(candidate.publicKey);
        return {
          index,
          hintHex,
          matchedSigner: candidate.publicKey,
          cryptographicallyValid: true,
          status: 'valid',
          reason: `Cryptographically verified against ${layer} signer ${candidate.publicKey}`,
        };
      }
    }

    return {
      index,
      hintHex,
      matchedSigner: hintMatches[0].publicKey,
      cryptographicallyValid: false,
      status: 'invalid',
      reason: `Signature hint matched ${hintMatches[0].publicKey}, but Ed25519 verification against the ${layer} transaction hash failed`,
    };
  });

  const verifiedCount = details.filter((d) => d.status === 'valid').length;
  const invalidCount = details.filter((d) => d.status === 'invalid').length;
  const unknownSignerCount = details.filter((d) => d.status === 'unknown_signer').length;
  const missingExpectedSigners = expectedSigners.filter((pk) => !verifiedSigners.has(pk));

  return {
    layer,
    signatureCount: signatures.length,
    verifiedCount,
    invalidCount,
    unknownSignerCount,
    missingExpectedSigners,
    hasAtLeastOneValidSignature: verifiedCount > 0,
    allExpectedSignersPresentAndValid:
      expectedSigners.length > 0 && missingExpectedSigners.length === 0 && invalidCount === 0,
    details,
  };
}

/**
 * 4. Independently audit inner transaction signatures and outer fee-bump signatures.
 * Never treats valid inner signatures as proof that the outer fee-bump envelope is authorized.
 */
export function auditFeeBumpSignatures(
  feeBump: FeeBumpTransaction,
  options: {
    expectedInnerSigners?: string[];
    expectedOuterSigners?: string[];
  } = {},
): FeeBumpSignatureAuditReport {
  const innerTx = feeBump.innerTransaction;
  const expectedInner =
    options.expectedInnerSigners && options.expectedInnerSigners.length > 0
      ? options.expectedInnerSigners
      : [innerTx.source];
  const expectedOuter =
    options.expectedOuterSigners && options.expectedOuterSigners.length > 0
      ? options.expectedOuterSigners
      : [feeBump.feeSource];

  const inner = auditLayerSignatures('inner', innerTx.hash(), innerTx.signatures, expectedInner);
  const outer = auditLayerSignatures('outer', feeBump.hash(), feeBump.signatures, expectedOuter);

  const blockingIssues: string[] = [];
  const warnings: string[] = [];

  if (inner.signatureCount === 0) {
    blockingIssues.push('Inner transaction has no signatures');
  } else if (inner.invalidCount > 0) {
    blockingIssues.push(
      `Inner transaction contains ${inner.invalidCount} cryptographically invalid signature(s)`,
    );
  } else if (inner.missingExpectedSigners.length > 0) {
    blockingIssues.push(
      `Inner transaction is missing valid signature(s) from: ${inner.missingExpectedSigners.join(', ')}`,
    );
  }

  if (outer.signatureCount === 0) {
    blockingIssues.push(
      `Outer fee-bump envelope has no signatures; fee-payer (${feeBump.feeSource}) has not authorized fee payment`,
    );
  } else if (outer.invalidCount > 0) {
    blockingIssues.push(
      `Outer fee-bump envelope contains ${outer.invalidCount} cryptographically invalid signature(s)`,
    );
  } else if (outer.missingExpectedSigners.length > 0) {
    blockingIssues.push(
      `Outer fee-bump envelope is missing valid signature(s) from: ${outer.missingExpectedSigners.join(', ')}`,
    );
  }

  if (inner.unknownSignerCount > 0) {
    warnings.push(
      `Inner transaction has ${inner.unknownSignerCount} signature(s) from unrecognized signer(s); verify against on-chain account signers`,
    );
  }
  if (outer.unknownSignerCount > 0) {
    warnings.push(
      `Outer fee-bump envelope has ${outer.unknownSignerCount} signature(s) from unrecognized signer(s); verify against fee-payer account signers`,
    );
  }

  const authorizationBoundaryNotes = [
    'Inner signatures authorize the inner transaction hash (operations, source account, sequence, memo, preconditions).',
    'Outer fee-bump signatures authorize the outer fee-bump hash (covering feeSource, outer maxFee, and the inner transaction).',
    'Valid inner signatures NEVER authorize the outer fee-bump envelope — the fee-payer account must sign the outer envelope separately.',
  ];

  return {
    inner,
    outer,
    authorizationBoundaryNotes,
    blockingIssues,
    warnings,
  };
}

/**
 * 5. Verify nested envelope structural integrity across XDR serialization &
 * deserialization round trip, independently from signature verification.
 */
export function verifyNestedEnvelopeRoundTrip(
  feeBump: FeeBumpTransaction,
  networkPassphrase: string,
  referenceInnerTx?: Transaction,
): NestedEnvelopeRoundTripReport {
  const originalInner = referenceInnerTx ?? feeBump.innerTransaction;
  const serializedXdr = feeBump.toXDR();
  const decoded = decodeFeeBumpEnvelope(serializedXdr, networkPassphrase);
  const decodedInner = decoded.innerTransaction;

  const originalOuterHash = feeBump.hash().toString('hex');
  const decodedOuterHash = decoded.hash().toString('hex');
  const originalInnerHash = originalInner.hash().toString('hex');
  const decodedInnerHash = decodedInner.hash().toString('hex');

  const differences: RoundTripFieldDiff[] = [];

  const compareField = (field: string, origVal: string, decVal: string): void => {
    if (origVal !== decVal) {
      differences.push({ field, original: origVal, decoded: decVal });
    }
  };

  compareField(
    'outer.envelopeType',
    feeBump.toEnvelope().switch().name,
    decoded.toEnvelope().switch().name,
  );
  compareField('outer.feeSource', feeBump.feeSource, decoded.feeSource);
  compareField('outer.fee', feeBump.fee, decoded.fee);
  compareField('outer.hash', originalOuterHash, decodedOuterHash);

  compareField('inner.source', originalInner.source, decodedInner.source);
  compareField('inner.sequence', originalInner.sequence, decodedInner.sequence);
  compareField('inner.fee', originalInner.fee, decodedInner.fee);
  compareField('inner.hash', originalInnerHash, decodedInnerHash);
  compareField(
    'inner.memo',
    JSON.stringify(formatMemo(originalInner.memo)),
    JSON.stringify(formatMemo(decodedInner.memo)),
  );
  compareField(
    'inner.timeBounds',
    JSON.stringify(originalInner.timeBounds ?? null),
    JSON.stringify(decodedInner.timeBounds ?? null),
  );
  compareField(
    'inner.operationCount',
    String(originalInner.operations.length),
    String(decodedInner.operations.length),
  );

  const extractOperationXdrs = (tx: Transaction): string[] => {
    const env = tx.toEnvelope();
    const ops =
      env.switch().name === 'envelopeTypeTxV0'
        ? env.v0().tx().operations()
        : env.v1().tx().operations();
    return ops.map((op) => op.toXDR('base64'));
  };

  const origOpXdrs = extractOperationXdrs(originalInner);
  const decOpXdrs = extractOperationXdrs(decodedInner);
  const maxOps = Math.max(origOpXdrs.length, decOpXdrs.length);
  for (let i = 0; i < maxOps; i += 1) {
    compareField(
      `inner.operations[${i}]`,
      origOpXdrs[i] ?? '<missing>',
      decOpXdrs[i] ?? '<missing>',
    );
  }

  const outerEnvelopeTypePreserved =
    feeBump.toEnvelope().switch().name === decoded.toEnvelope().switch().name;
  const outerHashPreserved = originalOuterHash === decodedOuterHash;
  const innerHashPreserved = originalInnerHash === decodedInnerHash;
  const innerOperationsPreserved = !differences.some((d) => d.field.startsWith('inner.operation'));
  const innerParametersPreserved = !differences.some(
    (d) =>
      d.field === 'inner.source' ||
      d.field === 'inner.sequence' ||
      d.field === 'inner.fee' ||
      d.field === 'inner.memo' ||
      d.field === 'inner.timeBounds',
  );

  return {
    structuralIntegrityValid: differences.length === 0,
    outerEnvelopeTypePreserved,
    outerHashPreserved,
    innerHashPreserved,
    innerOperationsPreserved,
    innerParametersPreserved,
    originalOuterHash,
    decodedOuterHash,
    originalInnerHash,
    decodedInnerHash,
    differences,
    note: 'Structural XDR round-trip integrity is evaluated independently from cryptographic signature verification and does not imply ledger acceptance.',
  };
}

/**
 * 6. Produce a comprehensive pre-submission assessment combining nested
 * inspection, fee/account validation, independent signature audits, and
 * XDR round-trip integrity checks. Never signs or submits.
 */
export function assessFeeBumpPreSubmission(
  feeBumpOrXdr: FeeBumpTransaction | string,
  options: {
    networkPassphrase: string;
    feePolicy: FeeValidationPolicy;
    expectedInnerSigners?: string[];
    expectedOuterSigners?: string[];
    referenceInnerTx?: Transaction;
  },
): FeeBumpPreSubmissionAssessment {
  const feeBump =
    typeof feeBumpOrXdr === 'string'
      ? decodeFeeBumpEnvelope(feeBumpOrXdr, options.networkPassphrase)
      : feeBumpOrXdr;

  const inspection = inspectFeeBumpEnvelope(feeBump, options.networkPassphrase);
  const feeValidation = validateFeeBumpConfiguration(feeBump, options.feePolicy);
  const signatureAudit = auditFeeBumpSignatures(feeBump, {
    expectedInnerSigners: options.expectedInnerSigners,
    expectedOuterSigners: options.expectedOuterSigners,
  });
  const roundTripIntegrity = verifyNestedEnvelopeRoundTrip(
    feeBump,
    options.networkPassphrase,
    options.referenceInnerTx,
  );

  const blockingIssues = [
    ...feeValidation.blockingIssues,
    ...signatureAudit.blockingIssues,
    ...(roundTripIntegrity.structuralIntegrityValid
      ? []
      : [
          `Nested envelope round-trip mismatch detected across ${roundTripIntegrity.differences.length} field(s)`,
        ]),
  ];

  const warnings = [...feeValidation.warnings, ...signatureAudit.warnings];
  const recommendedActions: string[] = [];

  if (!feeValidation.feeSourceValid) {
    recommendedActions.push('Supply a valid Stellar G... or M... address as the outer feeSource.');
  }
  if (!feeValidation.withinPolicyLimit) {
    recommendedActions.push(
      'Lower the outer maxFee or seek explicit approval to raise the application fee policy ceiling.',
    );
  }
  if (signatureAudit.inner.missingExpectedSigners.length > 0) {
    recommendedActions.push(
      `Collect valid inner transaction signature(s) from: ${signatureAudit.inner.missingExpectedSigners.join(', ')}.`,
    );
  }
  if (
    signatureAudit.outer.signatureCount === 0 ||
    signatureAudit.outer.missingExpectedSigners.length > 0
  ) {
    recommendedActions.push(
      `Have the fee-paying account (${feeBump.feeSource}) sign the outer fee-bump envelope separately.`,
    );
  }
  if (!roundTripIntegrity.structuralIntegrityValid) {
    recommendedActions.push(
      'Reconstruct the fee-bump envelope from the canonical inner transaction; do not submit a mutated envelope.',
    );
  }
  if (blockingIssues.length === 0) {
    recommendedActions.push(
      'Envelope passed offline structural, fee, and signature checks; verify live account balances, sequence numbers, and network fees before submitting.',
    );
  }

  const innerSignatureStatus: FeeBumpPreSubmissionAssessment['innerSignatureStatus'] =
    signatureAudit.inner.invalidCount > 0
      ? 'invalid'
      : signatureAudit.inner.allExpectedSignersPresentAndValid
        ? 'verified'
        : 'incomplete';

  const outerSignatureStatus: FeeBumpPreSubmissionAssessment['outerSignatureStatus'] =
    signatureAudit.outer.invalidCount > 0
      ? 'invalid'
      : signatureAudit.outer.signatureCount === 0
        ? 'missing'
        : signatureAudit.outer.allExpectedSignersPresentAndValid
          ? 'verified'
          : 'invalid';

  const outerFeeStatus: FeeBumpPreSubmissionAssessment['outerFeeStatus'] = !feeValidation.valid
    ? 'invalid'
    : feeValidation.warnings.length > 0
      ? 'warning'
      : 'valid';

  return {
    readyForSubmission: blockingIssues.length === 0,
    feePayerStatus:
      feeValidation.feeSourceValid &&
      !feeValidation.blockingIssues.some((b) => b.includes('expected fee payer'))
        ? 'valid'
        : 'invalid',
    outerFeeStatus,
    innerTransactionStatus: inspection.inner.operationCount > 0 ? 'valid' : 'invalid',
    innerSignatureStatus,
    outerSignatureStatus,
    nestedEnvelopeIntegrityStatus: roundTripIntegrity.structuralIntegrityValid
      ? 'intact'
      : 'corrupted',
    inspection,
    feeValidation,
    signatureAudit,
    roundTripIntegrity,
    blockingIssues,
    warnings,
    recommendedActions,
    disclaimer:
      'Local structural and signature validation does NOT guarantee ledger acceptance (live sequence numbers, account reserves, multisig thresholds, and base-fee surges are evaluated by Stellar validators at submission time).',
  };
}

/**
 * 7. Practical offline demonstration covering all 7 required scenarios.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';

  // Ephemeral test keypairs generated in memory — no secrets committed or persisted.
  const innerSource = Keypair.random();
  const destination = Keypair.random();
  const feePayer = Keypair.random();

  // Build and sign a standard payment transaction (inner layer).
  const innerTx = new TransactionBuilder(new Account(innerSource.publicKey(), '100'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destination.publicKey(),
        asset: Asset.native(),
        amount: '25.0000000',
      }),
    )
    .addMemo(Memo.text('invoice-455'))
    .setTimeout(300)
    .build();
  innerTx.sign(innerSource);

  // Scenario 1: Construct fee-bump around payment (unsigned outer envelope).
  const constructed = constructFeeBumpTransaction({
    innerTransaction: innerTx,
    feeSource: feePayer.publicKey(),
    maxFeeStroops: 2000n,
    networkPassphrase: Networks.TESTNET,
  });

  // Scenario 2 & 3 & 4: Assess before outer fee-payer signs (detects missing outer signature).
  const beforeOuterSign = assessFeeBumpPreSubmission(constructed.feeBumpTransaction, {
    networkPassphrase: Networks.TESTNET,
    feePolicy: { maxAllowedFeeStroops: 10_000n, warnFeeStroops: 5_000n },
    expectedInnerSigners: [innerSource.publicKey()],
    expectedOuterSigners: [feePayer.publicKey()],
    referenceInnerTx: innerTx,
  });

  // Sign outer fee-bump separately with fee-payer keypair and re-audit (Scenario 6: XDR round trip).
  constructed.feeBumpTransaction.sign(feePayer);
  const afterOuterSign = assessFeeBumpPreSubmission(constructed.feeBumpTransaction.toXDR(), {
    networkPassphrase: Networks.TESTNET,
    feePolicy: { maxAllowedFeeStroops: 10_000n, warnFeeStroops: 5_000n },
    expectedInnerSigners: [innerSource.publicKey()],
    expectedOuterSigners: [feePayer.publicKey()],
    referenceInnerTx: innerTx,
  });

  // Scenario 5: Invalid fee policy violation (outer fee above policy ceiling).
  const excessiveFeeAssessment = assessFeeBumpPreSubmission(constructed.feeBumpTransaction, {
    networkPassphrase: Networks.TESTNET,
    feePolicy: { maxAllowedFeeStroops: 500n },
    expectedInnerSigners: [innerSource.publicKey()],
    expectedOuterSigners: [feePayer.publicKey()],
  });

  // Scenario 7: Reject unsupported envelope (wrapping a fee-bump inside another fee-bump).
  let unsupportedEnvelopeError = '';
  try {
    constructFeeBumpTransaction({
      innerTransaction: constructed.feeBumpTransaction.toXDR(),
      feeSource: feePayer.publicKey(),
      maxFeeStroops: 4000n,
      networkPassphrase: Networks.TESTNET,
    });
  } catch (err) {
    unsupportedEnvelopeError = err instanceof Error ? err.message : String(err);
  }

  const report = {
    mode: 'offline_audit_no_network_submission',
    scenarios: {
      missingOuterSignature: {
        readyForSubmission: beforeOuterSign.readyForSubmission,
        innerSignatureStatus: beforeOuterSign.innerSignatureStatus,
        outerSignatureStatus: beforeOuterSign.outerSignatureStatus,
        blockingIssues: beforeOuterSign.blockingIssues,
      },
      fullySignedAndRoundTripped: {
        readyForSubmission: afterOuterSign.readyForSubmission,
        outerFeeXlm: afterOuterSign.inspection.outerFeeXlm,
        innerFeeXlm: afterOuterSign.inspection.inner.feeXlm,
        feeSourceMatchesInnerSource: afterOuterSign.inspection.feeSourceMatchesInnerSource,
        innerSignatureStatus: afterOuterSign.innerSignatureStatus,
        outerSignatureStatus: afterOuterSign.outerSignatureStatus,
        nestedEnvelopeIntegrityStatus: afterOuterSign.nestedEnvelopeIntegrityStatus,
      },
      excessiveFeePolicyRejection: {
        readyForSubmission: excessiveFeeAssessment.readyForSubmission,
        outerFeeStatus: excessiveFeeAssessment.outerFeeStatus,
        blockingIssues: excessiveFeeAssessment.blockingIssues,
      },
      unsupportedNestedFeeBumpRejection: {
        rejected: unsupportedEnvelopeError.length > 0,
        error: unsupportedEnvelopeError,
      },
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(chalk.bold('Stellar Transaction Fee-Bump & Nested Envelope Integrity Auditor'));
  console.log(`Outer hash:   ${afterOuterSign.inspection.outerHash}`);
  console.log(`Inner hash:   ${afterOuterSign.inspection.inner.hash}`);
  console.log(`Fee payer:    ${afterOuterSign.inspection.feeSource}`);
  console.log(`Inner source: ${afterOuterSign.inspection.inner.source}`);
  console.log(
    `Fees:         outer=${afterOuterSign.inspection.outerFeeXlm} vs inner=${afterOuterSign.inspection.inner.feeXlm}`,
  );
  console.log(
    chalk.yellow(
      `Before outer sign: ready=${beforeOuterSign.readyForSubmission} (inner=${beforeOuterSign.innerSignatureStatus}, outer=${beforeOuterSign.outerSignatureStatus})`,
    ),
  );
  console.log(
    chalk.green(
      `After outer sign:  ready=${afterOuterSign.readyForSubmission} (inner=${afterOuterSign.innerSignatureStatus}, outer=${afterOuterSign.outerSignatureStatus}, roundTrip=${afterOuterSign.nestedEnvelopeIntegrityStatus})`,
    ),
  );
  console.log(
    chalk.red(
      `Policy cap test:   ready=${excessiveFeeAssessment.readyForSubmission} (${excessiveFeeAssessment.blockingIssues[0]})`,
    ),
  );
  console.log(chalk.gray(`Nested fee-bump rejected: ${unsupportedEnvelopeError}`));
  console.log(chalk.gray('Offline audit complete — no transaction was submitted to any network.'));
}
