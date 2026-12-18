import {
  FeeBumpTransaction,
  Networks,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';

export type TransactionFormat = 'v0' | 'v1' | 'fee-bump' | 'unknown';
export type PreconditionType = 'none' | 'time' | 'v2' | 'v0-time' | 'unsupported';
export type SafetyAssessment = 'safe' | 'warning' | 'unsafe';

export interface NetworkSnapshot {
  networkIdentifier?: string;
  networkPassphrase?: string;
  currentTimestamp?: number;
  currentLedgerSequence?: number;
}

export interface AccountSequenceSnapshot {
  sequence: string;
  sequenceAgeSeconds?: number;
  sequenceLedger?: number;
  networkIdentifier?: string;
  networkPassphrase?: string;
}

export interface ValidationPolicy {
  strict?: boolean;
  expirationWarningThresholdSeconds?: number;
}

export interface AuditOptions {
  network?: {
    identifier?: string;
    passphrase?: string;
  };
  networkSnapshot?: NetworkSnapshot;
  accountSequenceSnapshot?: AccountSequenceSnapshot | string;
  policy?: ValidationPolicy;
}

export interface DecodedTransaction {
  transaction: Transaction | FeeBumpTransaction;
  transactionFormat: TransactionFormat;
  preconditionType: PreconditionType;
  sourceAccount: string;
  sequenceNumber: string;
  transactionHash?: string;
  timeBounds?: { minTime: string; maxTime: string };
  ledgerBounds?: { minLedger: number; maxLedger: number };
  minAccountSequence?: string;
  minAccountSequenceAge?: number;
  minAccountSequenceLedgerGap?: number;
  networkPassphrase?: string;
}

export interface SafetyFinding {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface SafetyReport {
  transactionHash?: string;
  transactionSourceAccount?: string;
  transactionSequenceNumber?: string;
  transactionFormat: TransactionFormat;
  preconditionType: PreconditionType;
  timeBounds?: { minTime: string; maxTime: string };
  ledgerBounds?: { minLedger: number; maxLedger: number };
  sequencePreconditions: {
    minimumSequenceNumber?: string;
    minimumSequenceAgeSeconds?: number;
    minimumSequenceLedgerGap?: number;
  };
  suppliedCurrentTimestamp?: number;
  suppliedCurrentLedgerSequence?: number;
  validationFindings: SafetyFinding[];
  unverifiableConditions: string[];
  overallSafety: SafetyAssessment;
  decodeError?: string;
}

type TransactionInput = string | xdr.TransactionEnvelope | Transaction | FeeBumpTransaction;

interface PreconditionFields {
  timeBounds?: { minTime: string; maxTime: string };
  ledgerBounds?: { minLedger: number; maxLedger: number };
  minAccountSequence?: string;
  minAccountSequenceAge?: number;
  minAccountSequenceLedgerGap?: number;
}

function isSdkTransaction(value: unknown): value is Transaction | FeeBumpTransaction {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { toEnvelope?: unknown; toXDR?: unknown };
  return typeof candidate.toEnvelope === 'function' && typeof candidate.toXDR === 'function';
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function parseNonNegativeInteger(value: unknown, label: string): number {
  const parsed = asNumber(value);
  if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return parsed;
}

function formatEnvelopeType(envelope: xdr.TransactionEnvelope): TransactionFormat {
  const name = envelope.switch().name;
  if (name === 'envelopeTypeTxV0') return 'v0';
  if (name === 'envelopeTypeTx') return 'v1';
  if (name === 'envelopeTypeTxFeeBump') return 'fee-bump';
  return 'unknown';
}

function rawPreconditionType(envelope: xdr.TransactionEnvelope): PreconditionType {
  const format = formatEnvelopeType(envelope);
  if (format === 'v0') return 'v0-time';
  if (format === 'fee-bump') {
    const inner = envelope.feeBump().tx().innerTx();
    if (inner.switch().name !== 'envelopeTypeTx') return 'unsupported';
    return rawPreconditionType(xdr.TransactionEnvelope.envelopeTypeTx(inner.value()));
  }
  if (format !== 'v1') return 'unsupported';

  const condition = envelope.v1().tx().cond();
  const name = condition.switch().name;
  if (name === 'precondNone') return 'none';
  if (name === 'precondTime') return 'time';
  if (name === 'precondV2') return 'v2';
  return 'unsupported';
}

function extractPreconditions(transaction: Transaction): PreconditionFields {
  return {
    timeBounds: transaction.timeBounds,
    ledgerBounds: transaction.ledgerBounds,
    minAccountSequence: transaction.minAccountSequence,
    minAccountSequenceAge: transaction.minAccountSequenceAge,
    minAccountSequenceLedgerGap: transaction.minAccountSequenceLedgerGap,
  };
}

function transactionForDecoding(
  input: TransactionInput,
  networkPassphrase: string,
): Transaction | FeeBumpTransaction {
  if (isSdkTransaction(input)) {
    return input;
  }
  if (typeof input === 'string') {
    return TransactionBuilder.fromXDR(input, networkPassphrase);
  }
  return TransactionBuilder.fromXDR(input, networkPassphrase);
}

/**
 * Decodes a transaction envelope without signing or submitting it.
 *
 * The supplied passphrase is used for SDK parsing and hash computation. It
 * is not proof that the envelope was created for that network because Stellar
 * transaction XDR does not contain a network identifier.
 */
export function decodeTransactionEnvelope(
  input: TransactionInput,
  networkPassphrase: string = Networks.TESTNET,
): DecodedTransaction {
  let transaction: Transaction | FeeBumpTransaction;
  try {
    transaction = transactionForDecoding(input, networkPassphrase);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to decode transaction envelope: ${message}`);
  }

  let envelope: xdr.TransactionEnvelope;
  try {
    envelope = transaction.toEnvelope();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read transaction envelope: ${message}`);
  }

  const transactionFormat = formatEnvelopeType(envelope);
  const preconditionType = rawPreconditionType(envelope);
  const inner =
    transaction instanceof FeeBumpTransaction ? transaction.innerTransaction : transaction;
  const fields = extractPreconditions(inner);

  let transactionHash: string | undefined;
  try {
    transactionHash = transaction.hash().toString('hex');
  } catch {
    transactionHash = undefined;
  }

  return {
    transaction,
    transactionFormat,
    preconditionType,
    sourceAccount: inner.source,
    sequenceNumber: inner.sequence,
    transactionHash,
    ...fields,
    networkPassphrase: transaction.networkPassphrase,
  };
}

function addFinding(
  findings: SafetyFinding[],
  code: string,
  severity: SafetyFinding['severity'],
  message: string,
): void {
  findings.push({ code, severity, message });
}

function addUnverifiable(unverifiable: string[], condition: string): void {
  if (!unverifiable.includes(condition)) unverifiable.push(condition);
}

function getAccountSnapshot(
  snapshot: AuditOptions['accountSequenceSnapshot'],
): AccountSequenceSnapshot | undefined {
  if (typeof snapshot === 'string') {
    return { sequence: snapshot };
  }
  return snapshot;
}

function validateTimeBounds(
  fields: PreconditionFields,
  currentTimestamp: number | undefined,
  warningThresholdSeconds: number,
  findings: SafetyFinding[],
  unverifiable: string[],
): void {
  if (!fields.timeBounds) return;

  const minTime = Number(fields.timeBounds.minTime);
  const maxTime = Number(fields.timeBounds.maxTime);
  if (!Number.isSafeInteger(minTime) || minTime < 0) {
    addFinding(findings, 'invalid-min-time', 'error', 'Minimum time bound is invalid');
    return;
  }
  if (!Number.isSafeInteger(maxTime) || maxTime < 0) {
    addFinding(findings, 'invalid-max-time', 'error', 'Maximum time bound is invalid');
    return;
  }
  if (maxTime > 0 && minTime > maxTime) {
    addFinding(
      findings,
      'invalid-time-window',
      'error',
      `Minimum time ${minTime} exceeds maximum time ${maxTime}`,
    );
    return;
  }
  if (currentTimestamp === undefined) {
    addUnverifiable(unverifiable, 'current timestamp');
    addFinding(
      findings,
      'missing-current-time',
      'warning',
      'Time bounds cannot be evaluated without a supplied current timestamp',
    );
    return;
  }

  if (minTime > 0 && currentTimestamp < minTime) {
    addFinding(
      findings,
      'not-yet-valid',
      'error',
      `Transaction is not yet valid; minimum time is ${minTime}`,
    );
  }
  if (maxTime > 0 && currentTimestamp > maxTime) {
    addFinding(findings, 'expired', 'error', `Transaction expired at maximum time ${maxTime}`);
  } else if (maxTime > 0 && maxTime - currentTimestamp <= warningThresholdSeconds) {
    addFinding(
      findings,
      'approaching-expiration',
      'warning',
      `Transaction expires at ${maxTime}, within ${warningThresholdSeconds} seconds`,
    );
  }
}

function validateLedgerBounds(
  fields: PreconditionFields,
  currentLedgerSequence: number | undefined,
  findings: SafetyFinding[],
  unverifiable: string[],
): void {
  if (!fields.ledgerBounds) return;

  const { minLedger, maxLedger } = fields.ledgerBounds;
  if (
    !Number.isSafeInteger(minLedger) ||
    minLedger < 0 ||
    !Number.isSafeInteger(maxLedger) ||
    maxLedger < 0
  ) {
    addFinding(findings, 'invalid-ledger-window', 'error', 'Ledger bounds are invalid');
    return;
  }
  if (maxLedger > 0 && minLedger > maxLedger) {
    addFinding(
      findings,
      'invalid-ledger-window',
      'error',
      `Minimum ledger ${minLedger} exceeds maximum ledger ${maxLedger}`,
    );
    return;
  }
  if (currentLedgerSequence === undefined) {
    addUnverifiable(unverifiable, 'current ledger sequence');
    addFinding(
      findings,
      'missing-current-ledger',
      'warning',
      'Ledger bounds cannot be evaluated without a supplied current ledger sequence',
    );
    return;
  }
  if (minLedger > 0 && currentLedgerSequence < minLedger) {
    addFinding(
      findings,
      'minimum-ledger-not-reached',
      'error',
      `Minimum ledger ${minLedger} has not been reached`,
    );
  }
  if (maxLedger > 0 && currentLedgerSequence > maxLedger) {
    addFinding(
      findings,
      'maximum-ledger-exceeded',
      'error',
      `Maximum ledger ${maxLedger} has been exceeded`,
    );
  }
}

function validateSequencePreconditions(
  fields: PreconditionFields,
  transactionSequence: string,
  accountSnapshot: AccountSequenceSnapshot | undefined,
  currentLedgerSequence: number | undefined,
  findings: SafetyFinding[],
  unverifiable: string[],
): void {
  if (!accountSnapshot) {
    addUnverifiable(unverifiable, 'account sequence snapshot');
    addFinding(
      findings,
      'missing-account-sequence',
      'warning',
      'Account sequence context is unavailable; local checks are not authoritative',
    );
    return;
  }

  const accountSequence = BigInt(accountSnapshot.sequence);
  const transactionSequenceNumber = BigInt(transactionSequence);
  if (transactionSequenceNumber <= accountSequence) {
    addFinding(
      findings,
      'stale-transaction-sequence',
      'error',
      `Transaction sequence ${transactionSequence} is not newer than account sequence ${accountSnapshot.sequence}`,
    );
  } else if (transactionSequenceNumber > accountSequence + 1n) {
    addFinding(
      findings,
      'conflicting-transaction-sequence',
      'error',
      `Transaction sequence ${transactionSequence} skips account sequence ${accountSnapshot.sequence}`,
    );
  }

  if (fields.minAccountSequence !== undefined) {
    const minimum = BigInt(fields.minAccountSequence);
    if (accountSequence < minimum) {
      addFinding(
        findings,
        'minimum-sequence-not-reached',
        'error',
        `Account sequence ${accountSnapshot.sequence} is below minimum ${fields.minAccountSequence}`,
      );
    }
  }

  if ((fields.minAccountSequenceAge ?? 0) > 0) {
    const age = accountSnapshot.sequenceAgeSeconds;
    if (age === undefined) {
      addUnverifiable(unverifiable, 'account sequence age');
      addFinding(
        findings,
        'missing-account-sequence-age',
        'warning',
        'Minimum sequence age cannot be evaluated without sequence age information',
      );
    } else if (age < (fields.minAccountSequenceAge as number)) {
      addFinding(
        findings,
        'minimum-sequence-age-not-reached',
        'error',
        `Account sequence age ${age} is below minimum ${fields.minAccountSequenceAge}`,
      );
    }
  }

  if ((fields.minAccountSequenceLedgerGap ?? 0) > 0) {
    const sequenceLedger = accountSnapshot.sequenceLedger;
    if (sequenceLedger === undefined || currentLedgerSequence === undefined) {
      addUnverifiable(unverifiable, 'account sequence ledger gap');
      addFinding(
        findings,
        'missing-account-sequence-ledger-gap',
        'warning',
        'Minimum sequence ledger gap cannot be evaluated without sequence and current ledger context',
      );
    } else {
      const gap = currentLedgerSequence - sequenceLedger;
      if (gap < (fields.minAccountSequenceLedgerGap as number)) {
        addFinding(
          findings,
          'minimum-sequence-ledger-gap-not-reached',
          'error',
          `Account sequence ledger gap ${gap} is below minimum ${fields.minAccountSequenceLedgerGap}`,
        );
      }
    }
  }
}

/**
 * Evaluates decoded transaction fields against supplied snapshots and policy.
 * This is deliberately local preflight, not definitive network acceptance.
 */
export function validatePreconditions(
  decoded: DecodedTransaction,
  options: AuditOptions = {},
): SafetyReport {
  const snapshot = options.networkSnapshot ?? {};
  const accountSnapshot = getAccountSnapshot(options.accountSequenceSnapshot);
  const findings: SafetyFinding[] = [];
  const unverifiable: string[] = [];
  const warningThreshold = parseNonNegativeInteger(
    options.policy?.expirationWarningThresholdSeconds ?? 300,
    'expirationWarningThresholdSeconds',
  );

  const currentTimestamp = asNumber(snapshot.currentTimestamp);
  const currentLedgerSequence = asNumber(snapshot.currentLedgerSequence);
  const fields = extractPreconditions(
    decoded.transaction instanceof FeeBumpTransaction
      ? decoded.transaction.innerTransaction
      : decoded.transaction,
  );

  if (currentTimestamp === undefined) {
    addUnverifiable(unverifiable, 'current timestamp');
    addFinding(
      findings,
      'missing-current-time',
      'warning',
      'A supplied current timestamp is required for time-bound validation',
    );
  }
  if (currentLedgerSequence === undefined) {
    addUnverifiable(unverifiable, 'current ledger sequence');
    addFinding(
      findings,
      'missing-current-ledger',
      'warning',
      'A supplied current ledger sequence is required for ledger validation',
    );
  }

  const selectedPassphrase = options.network?.passphrase;
  const snapshotPassphrase = snapshot.networkPassphrase;
  if (selectedPassphrase && snapshotPassphrase && selectedPassphrase !== snapshotPassphrase) {
    addFinding(
      findings,
      'network-passphrase-mismatch',
      'error',
      'Selected network passphrase differs from the supplied snapshot',
    );
  }
  if (selectedPassphrase && decoded.networkPassphrase !== selectedPassphrase) {
    addFinding(
      findings,
      'transaction-network-mismatch',
      'error',
      'Transaction parse context differs from the selected network passphrase',
    );
  }
  if (
    options.network?.identifier &&
    snapshot.networkIdentifier &&
    options.network.identifier !== snapshot.networkIdentifier
  ) {
    addFinding(
      findings,
      'network-identifier-mismatch',
      'error',
      'Selected network identifier differs from the supplied snapshot',
    );
  }
  if (!selectedPassphrase) {
    addUnverifiable(unverifiable, 'network passphrase');
    addFinding(
      findings,
      'missing-network-passphrase',
      'warning',
      'A selected network passphrase is required for network-context checks',
    );
  }

  validateTimeBounds(fields, currentTimestamp, warningThreshold, findings, unverifiable);
  validateLedgerBounds(fields, currentLedgerSequence, findings, unverifiable);
  validateSequencePreconditions(
    fields,
    decoded.sequenceNumber,
    accountSnapshot,
    currentLedgerSequence,
    findings,
    unverifiable,
  );

  const hasErrors = findings.some((finding) => finding.severity === 'error');
  const hasWarnings = findings.some((finding) => finding.severity === 'warning');
  const strictReject = options.policy?.strict === true && unverifiable.length > 0;
  const overallSafety: SafetyAssessment =
    hasErrors || strictReject ? 'unsafe' : hasWarnings ? 'warning' : 'safe';

  return {
    transactionHash: decoded.transactionHash,
    transactionSourceAccount: decoded.sourceAccount,
    transactionSequenceNumber: decoded.sequenceNumber,
    transactionFormat: decoded.transactionFormat,
    preconditionType: decoded.preconditionType,
    timeBounds: decoded.timeBounds,
    ledgerBounds: decoded.ledgerBounds,
    sequencePreconditions: {
      minimumSequenceNumber: decoded.minAccountSequence,
      minimumSequenceAgeSeconds: decoded.minAccountSequenceAge,
      minimumSequenceLedgerGap: decoded.minAccountSequenceLedgerGap,
    },
    suppliedCurrentTimestamp: currentTimestamp,
    suppliedCurrentLedgerSequence: currentLedgerSequence,
    validationFindings: findings,
    unverifiableConditions: unverifiable,
    overallSafety,
  };
}

/**
 * Decodes and validates a transaction in one operation.
 *
 * Malformed input is represented in a structured unsafe report rather than
 * throwing, so callers can safely generate JSON or human-readable output.
 */
export function auditTransaction(
  input: TransactionInput,
  options: AuditOptions = {},
): SafetyReport {
  try {
    const decoded = decodeTransactionEnvelope(
      input,
      options.network?.passphrase ?? Networks.TESTNET,
    );
    return validatePreconditions(decoded, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      transactionFormat: 'unknown',
      preconditionType: 'unsupported',
      sequencePreconditions: {},
      validationFindings: [
        {
          code: 'decode-error',
          severity: 'error',
          message,
        },
      ],
      unverifiableConditions: ['transaction envelope'],
      overallSafety: 'unsafe',
      decodeError: message,
    };
  }
}

export function formatSafetyReport(
  report: SafetyReport,
  format: 'human' | 'json' = 'human',
): string {
  if (format === 'json') return JSON.stringify(report, null, 2);

  const lines = [
    `Overall safety: ${report.overallSafety.toUpperCase()}`,
    `Transaction format: ${report.transactionFormat}`,
    `Precondition type: ${report.preconditionType}`,
    `Source account: ${report.transactionSourceAccount ?? 'unavailable'}`,
    `Sequence number: ${report.transactionSequenceNumber ?? 'unavailable'}`,
    `Transaction hash: ${report.transactionHash ?? 'unavailable'}`,
  ];
  if (report.timeBounds) {
    lines.push(`Time bounds: ${report.timeBounds.minTime} to ${report.timeBounds.maxTime}`);
  }
  if (report.ledgerBounds) {
    lines.push(
      `Ledger bounds: ${report.ledgerBounds.minLedger} to ${report.ledgerBounds.maxLedger}`,
    );
  }
  const sequence = report.sequencePreconditions;
  if (
    sequence.minimumSequenceNumber !== undefined ||
    sequence.minimumSequenceAgeSeconds !== undefined ||
    sequence.minimumSequenceLedgerGap !== undefined
  ) {
    lines.push(
      `Sequence preconditions: min=${sequence.minimumSequenceNumber ?? 'none'}, ` +
        `age=${sequence.minimumSequenceAgeSeconds ?? 'none'}, ` +
        `ledger-gap=${sequence.minimumSequenceLedgerGap ?? 'none'}`,
    );
  }
  lines.push(`Supplied current timestamp: ${report.suppliedCurrentTimestamp ?? 'unavailable'}`);
  lines.push(
    `Supplied current ledger sequence: ${report.suppliedCurrentLedgerSequence ?? 'unavailable'}`,
  );
  if (report.validationFindings.length > 0) {
    lines.push('Findings:');
    for (const finding of report.validationFindings) {
      lines.push(`- [${finding.severity.toUpperCase()}] ${finding.code}: ${finding.message}`);
    }
  }
  if (report.unverifiableConditions.length > 0) {
    lines.push(`Unverifiable: ${report.unverifiableConditions.join(', ')}`);
  }
  lines.push('Note: passing local checks does not guarantee definitive network acceptance.');
  return lines.join('\n');
}

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const envelope = readFlag(args, '--xdr');
  if (!envelope) throw new Error('Usage: --xdr <base64> [--json] [--strict]');

  const report = auditTransaction(envelope, {
    network: {
      identifier: readFlag(args, '--network-id'),
      passphrase: readFlag(args, '--network-passphrase'),
    },
    networkSnapshot: {
      networkIdentifier: readFlag(args, '--network-id'),
      networkPassphrase: readFlag(args, '--network-passphrase'),
      currentTimestamp: readFlag(args, '--current-time')
        ? Number(readFlag(args, '--current-time'))
        : undefined,
      currentLedgerSequence: readFlag(args, '--current-ledger')
        ? Number(readFlag(args, '--current-ledger'))
        : undefined,
    },
    accountSequenceSnapshot: readFlag(args, '--account-sequence'),
    policy: {
      strict: hasFlag(args, '--strict'),
      expirationWarningThresholdSeconds: readFlag(args, '--warning-threshold')
        ? Number(readFlag(args, '--warning-threshold'))
        : undefined,
    },
  });

  process.stdout.write(
    `${formatSafetyReport(report, hasFlag(args, '--json') ? 'json' : 'human')}\n`,
  );
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
