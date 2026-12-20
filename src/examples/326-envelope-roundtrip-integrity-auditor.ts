/**
 * Example 326: Stellar Transaction Envelope Serialization and Round-Trip Integrity Auditor
 *
 * Demonstrates safe serialization, input-bounded Base64/XDR validation,
 * deserialization, optional-field-safe inspection, and canonical round-trip
 * integrity verification for standard and fee-bump Stellar transaction envelopes.
 *
 * Security & correctness notes:
 * - Uses only installed `@stellar/stellar-sdk` XDR and `TransactionBuilder` APIs.
 * - Serialization/round-trip consistency is strictly distinct from signature
 *   authorization, account balances, sequence validity, or ledger acceptance.
 * - Offline-safe: never exposes secret signing material and never submits transactions.
 */
import crypto from 'crypto';
import {
  Account,
  Asset,
  BASE_FEE,
  FeeBumpTransaction,
  Keypair,
  Memo,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import chalk from 'chalk';

export const DEFAULT_MAX_ENVELOPE_BYTES = 131_072; // 128 KiB
export const SUPPORTED_ENVELOPE_TYPES = new Set([
  'envelopeTypeTx',
  'envelopeTypeTxFeeBump',
  'envelopeTypeTxV0',
]);

export interface EnvelopeAuditOptions {
  networkPassphrase: string;
  /** Maximum accepted serialized input byte length (default 128 KiB). */
  maxInputBytes?: number;
  /** Optional restriction on permitted envelope switch names. */
  allowedEnvelopeTypes?: readonly string[];
}

export interface InputValidationResult {
  valid: boolean;
  byteLength: number;
  maxInputBytes: number;
  issues: string[];
}

export interface InspectedEnvelopeMetadata {
  envelopeType: string;
  transactionHash: string;
  sourceAccount: string;
  sequenceNumber: string | null;
  operationCount: number;
  feeStroops: string;
  signatureCount: number;
  memo: { type: string; value: string | null } | null;
  timeBounds: { minTime: string; maxTime: string } | null;
  feeBumpDetails: {
    feeSource: string;
    outerFeeStroops: string;
    outerSignatureCount: number;
    innerEnvelopeType: string;
    innerHash: string;
    innerSourceAccount: string;
    innerSequenceNumber: string;
    innerOperationCount: number;
    innerFeeStroops: string;
    innerSignatureCount: number;
  } | null;
}

export interface RoundTripVerificationResult {
  consistent: boolean;
  originalXdrSha256: string;
  canonicalXdrSha256: string;
  originalLength: number;
  canonicalLength: number;
  note: string;
}

export interface EnvelopeIntegrityAuditReport {
  inputValidation: InputValidationResult;
  deserializationStatus: 'ok' | 'failed' | 'unsupported';
  envelopeType: string | null;
  roundTrip: RoundTripVerificationResult | null;
  inspection: InspectedEnvelopeMetadata | null;
  structuralIssues: string[];
  unsupportedFeatures: string[];
  recommendedNextAction: string;
  submitted: false;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function formatMemoSafe(memo: Memo | undefined): { type: string; value: string | null } | null {
  if (!memo) return null;
  if (memo.type === 'none') return { type: 'none', value: null };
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
 * 1. Serialize a supported Stellar Transaction or FeeBumpTransaction into
 * canonical base64 XDR with size-limit checks.
 */
export function serializeEnvelope(
  envelope: Transaction | FeeBumpTransaction,
  maxBytes = DEFAULT_MAX_ENVELOPE_BYTES,
): { envelopeType: string; xdrBase64: string; sha256: string; byteLength: number } {
  if (!envelope || typeof envelope.toXDR !== 'function') {
    throw new Error('Expected a valid Transaction or FeeBumpTransaction instance to serialize');
  }
  const envelopeType = envelope.toEnvelope().switch().name;
  const xdrBase64 = envelope.toXDR();
  const byteLength = Buffer.byteLength(xdrBase64, 'utf8');
  if (byteLength === 0) {
    throw new Error('Serialization produced an empty XDR string');
  }
  if (byteLength > maxBytes) {
    throw new Error(
      `Serialized envelope (${byteLength} bytes) exceeds configured limit (${maxBytes} bytes)`,
    );
  }
  return {
    envelopeType,
    xdrBase64,
    sha256: sha256Hex(xdrBase64),
    byteLength,
  };
}

/**
 * 5. Safely validate raw serialized envelope input (non-empty, size bound,
 * strict Base64 structure) before passing it to XDR decoding.
 */
export function validateSerializedEnvelopeInput(
  raw: unknown,
  maxInputBytes = DEFAULT_MAX_ENVELOPE_BYTES,
): InputValidationResult {
  const issues: string[] = [];

  if (typeof raw !== 'string') {
    return {
      valid: false,
      byteLength: 0,
      maxInputBytes,
      issues: ['Serialized envelope must be a string'],
    };
  }

  const trimmed = raw.trim();
  const byteLength = Buffer.byteLength(trimmed, 'utf8');

  if (byteLength === 0) {
    issues.push('Serialized envelope input is empty');
  }
  if (byteLength > maxInputBytes) {
    issues.push(
      `Serialized envelope input (${byteLength} bytes) exceeds maximum allowed size (${maxInputBytes} bytes)`,
    );
  }
  if (byteLength > 0 && (trimmed.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed))) {
    issues.push('Input is not valid canonical Base64');
  }

  return {
    valid: issues.length === 0,
    byteLength,
    maxInputBytes,
    issues,
  };
}

/**
 * 4. Inspect a deserialized Transaction or FeeBumpTransaction safely, handling
 * optional fields (memo, timeBounds) without runtime errors.
 */
export function inspectDeserializedEnvelope(
  tx: Transaction | FeeBumpTransaction,
): InspectedEnvelopeMetadata {
  const envelopeType = tx.toEnvelope().switch().name;

  if (tx instanceof FeeBumpTransaction) {
    const inner = tx.innerTransaction;
    return {
      envelopeType,
      transactionHash: tx.hash().toString('hex'),
      sourceAccount: tx.feeSource,
      sequenceNumber: null,
      operationCount: inner.operations.length,
      feeStroops: tx.fee,
      signatureCount: tx.signatures.length,
      memo: formatMemoSafe(inner.memo),
      timeBounds: inner.timeBounds
        ? { minTime: String(inner.timeBounds.minTime), maxTime: String(inner.timeBounds.maxTime) }
        : null,
      feeBumpDetails: {
        feeSource: tx.feeSource,
        outerFeeStroops: tx.fee,
        outerSignatureCount: tx.signatures.length,
        innerEnvelopeType: inner.toEnvelope().switch().name,
        innerHash: inner.hash().toString('hex'),
        innerSourceAccount: inner.source,
        innerSequenceNumber: inner.sequence,
        innerOperationCount: inner.operations.length,
        innerFeeStroops: inner.fee,
        innerSignatureCount: inner.signatures.length,
      },
    };
  }

  return {
    envelopeType,
    transactionHash: tx.hash().toString('hex'),
    sourceAccount: tx.source,
    sequenceNumber: tx.sequence,
    operationCount: tx.operations.length,
    feeStroops: tx.fee,
    signatureCount: tx.signatures.length,
    memo: formatMemoSafe(tx.memo),
    timeBounds: tx.timeBounds
      ? { minTime: String(tx.timeBounds.minTime), maxTime: String(tx.timeBounds.maxTime) }
      : null,
    feeBumpDetails: null,
  };
}

/**
 * 2, 3, 6. Deserialize, inspect, and round-trip audit a serialized XDR envelope.
 * Never logs private keys and never submits to any network.
 */
export function auditSerializedEnvelope(
  rawInput: unknown,
  options: EnvelopeAuditOptions,
): EnvelopeIntegrityAuditReport {
  const maxBytes = options.maxInputBytes ?? DEFAULT_MAX_ENVELOPE_BYTES;
  const inputValidation = validateSerializedEnvelopeInput(rawInput, maxBytes);

  if (!inputValidation.valid) {
    return {
      inputValidation,
      deserializationStatus: 'failed',
      envelopeType: null,
      roundTrip: null,
      inspection: null,
      structuralIssues: [...inputValidation.issues],
      unsupportedFeatures: [],
      recommendedNextAction: 'Reject input and request a valid, bounded Base64 XDR envelope.',
      submitted: false,
    };
  }

  const trimmed = (rawInput as string).trim();
  const structuralIssues: string[] = [];
  const unsupportedFeatures: string[] = [];

  // Step 1: Parse raw XDR TransactionEnvelope to inspect the switch type safely.
  let rawEnvelope: xdr.TransactionEnvelope;
  try {
    rawEnvelope = xdr.TransactionEnvelope.fromXDR(trimmed, 'base64');
  } catch (err) {
    structuralIssues.push(
      `XDR decoding failed (malformed or truncated payload): ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      inputValidation,
      deserializationStatus: 'failed',
      envelopeType: null,
      roundTrip: null,
      inspection: null,
      structuralIssues,
      unsupportedFeatures,
      recommendedNextAction:
        'Do not forward this payload; regenerate the envelope using the Stellar SDK.',
      submitted: false,
    };
  }

  const envelopeType = rawEnvelope.switch().name;
  const allowedTypes = new Set(options.allowedEnvelopeTypes ?? [...SUPPORTED_ENVELOPE_TYPES]);

  if (!allowedTypes.has(envelopeType)) {
    unsupportedFeatures.push(
      `Envelope type "${envelopeType}" is not permitted by the configured allowlist (${[...allowedTypes].join(', ')})`,
    );
    return {
      inputValidation,
      deserializationStatus: 'unsupported',
      envelopeType,
      roundTrip: null,
      inspection: null,
      structuralIssues,
      unsupportedFeatures,
      recommendedNextAction: `Convert or reconstruct the transaction as one of the supported envelope types: ${[...allowedTypes].join(', ')}.`,
      submitted: false,
    };
  }

  // Step 2: Decode via TransactionBuilder.fromXDR for full SDK structural validation.
  let decoded: Transaction | FeeBumpTransaction;
  try {
    decoded = TransactionBuilder.fromXDR(trimmed, options.networkPassphrase);
  } catch (err) {
    structuralIssues.push(
      `SDK TransactionBuilder.fromXDR rejected envelope: ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      inputValidation,
      deserializationStatus: 'failed',
      envelopeType,
      roundTrip: null,
      inspection: null,
      structuralIssues,
      unsupportedFeatures,
      recommendedNextAction:
        'Inspect malformed fields and rebuild the transaction envelope from scratch.',
      submitted: false,
    };
  }

  // Step 3: Re-serialize canonically and compare exact XDR representation.
  const canonicalXdr = decoded.toXDR();
  const consistent = trimmed === canonicalXdr;
  if (!consistent) {
    structuralIssues.push(
      'Non-canonical or mutated XDR representation detected: re-serialized canonical XDR does not match original input byte-for-byte.',
    );
  }

  const roundTrip: RoundTripVerificationResult = {
    consistent,
    originalXdrSha256: sha256Hex(trimmed),
    canonicalXdrSha256: sha256Hex(canonicalXdr),
    originalLength: trimmed.length,
    canonicalLength: canonicalXdr.length,
    note: 'Round-trip consistency verifies serialization fidelity only; it does NOT establish signature authorization, account state, or ledger validity.',
  };

  const inspection = inspectDeserializedEnvelope(decoded);

  return {
    inputValidation,
    deserializationStatus: 'ok',
    envelopeType,
    roundTrip,
    inspection,
    structuralIssues,
    unsupportedFeatures,
    recommendedNextAction: consistent
      ? 'Serialization round trip passed. Proceed to independent policy, network-context, and signature verification before signing or submitting.'
      : 'Reject non-canonical/mutated XDR and investigate where the payload changed in transit.',
    submitted: false,
  };
}

/**
 * 7. Practical offline demonstration of all 5 required serialization scenarios.
 */
export async function run(params?: { json?: boolean }): Promise<void> {
  const jsonOutput = Boolean(params?.json) || process.env.JSON_OUTPUT === 'true';

  const source = Keypair.random();
  const destination = Keypair.random();
  const feePayer = Keypair.random();

  // 1. Standard payment round trip
  const standardTx = new TransactionBuilder(new Account(source.publicKey(), '10'), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destination.publicKey(),
        asset: Asset.native(),
        amount: '12.5000000',
      }),
    )
    .addMemo(Memo.text('roundtrip-450'))
    .setTimeout(300)
    .build();
  const standardSerialized = serializeEnvelope(standardTx);
  const standardAudit = auditSerializedEnvelope(standardSerialized.xdrBase64, {
    networkPassphrase: Networks.TESTNET,
  });

  // 2. Fee-bump round trip
  const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
    feePayer.publicKey(),
    '500',
    standardTx,
    Networks.TESTNET,
  );
  const feeBumpSerialized = serializeEnvelope(feeBumpTx);
  const feeBumpAudit = auditSerializedEnvelope(feeBumpSerialized.xdrBase64, {
    networkPassphrase: Networks.TESTNET,
  });

  // 3. Malformed XDR
  const malformedAudit = auditSerializedEnvelope('AAAA_not_valid_base64!!!', {
    networkPassphrase: Networks.TESTNET,
  });

  // 4. Unsupported envelope type (reject fee-bump when only standard envelopeTypeTx allowed)
  const unsupportedAudit = auditSerializedEnvelope(feeBumpSerialized.xdrBase64, {
    networkPassphrase: Networks.TESTNET,
    allowedEnvelopeTypes: ['envelopeTypeTx'],
  });

  // 5. Modified/truncated serialized input
  const truncatedXdr = standardSerialized.xdrBase64.slice(0, -8) + '========'.slice(0, 0);
  const modifiedAudit = auditSerializedEnvelope(truncatedXdr, {
    networkPassphrase: Networks.TESTNET,
  });

  const report = {
    mode: 'offline_serialization_audit_no_network_submission',
    scenarios: {
      standardPaymentRoundTrip: {
        status: standardAudit.deserializationStatus,
        envelopeType: standardAudit.envelopeType,
        consistent: standardAudit.roundTrip?.consistent,
      },
      feeBumpRoundTrip: {
        status: feeBumpAudit.deserializationStatus,
        envelopeType: feeBumpAudit.envelopeType,
        consistent: feeBumpAudit.roundTrip?.consistent,
      },
      malformedInput: {
        status: malformedAudit.deserializationStatus,
        issues: malformedAudit.structuralIssues,
      },
      unsupportedEnvelopeType: {
        status: unsupportedAudit.deserializationStatus,
        envelopeType: unsupportedAudit.envelopeType,
        unsupportedFeatures: unsupportedAudit.unsupportedFeatures,
      },
      modifiedPayload: {
        status: modifiedAudit.deserializationStatus,
        issues: modifiedAudit.structuralIssues,
      },
    },
  };

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(chalk.bold('Stellar Transaction Envelope Serialization & Round-Trip Auditor'));
  console.log(
    `1. Standard tx round trip: ${standardAudit.deserializationStatus} (consistent=${standardAudit.roundTrip?.consistent})`,
  );
  console.log(
    `2. Fee-bump round trip:    ${feeBumpAudit.deserializationStatus} (consistent=${feeBumpAudit.roundTrip?.consistent})`,
  );
  console.log(`3. Malformed input:        ${malformedAudit.deserializationStatus}`);
  console.log(
    `4. Unsupported type:       ${unsupportedAudit.deserializationStatus} (${unsupportedAudit.envelopeType})`,
  );
  console.log(`5. Truncated payload:      ${modifiedAudit.deserializationStatus}`);
  console.log(chalk.gray('Offline audit complete — no transaction was submitted to any network.'));
}
