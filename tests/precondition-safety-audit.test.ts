import {
  Account,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';

import {
  auditTransaction,
  decodeTransactionEnvelope,
  formatSafetyReport,
} from '../examples/transactions/precondition-safety-audit';

const NOW = 1_800_000_000;
const SOURCE = Keypair.random();

function buildTransaction(
  minTime: number,
  maxTime: number,
  extra?: {
    ledgerBounds?: { minLedger: number; maxLedger: number };
    minAccountSequence?: string;
    minAccountSequenceAge?: number;
    minAccountSequenceLedgerGap?: number;
  },
) {
  const builder = new TransactionBuilder(new Account(SOURCE.publicKey(), '100'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .setTimebounds(minTime, maxTime)
    .addOperation(Operation.bumpSequence({ bumpTo: '101' }));

  if (extra?.ledgerBounds) {
    builder.setLedgerbounds(extra.ledgerBounds.minLedger, extra.ledgerBounds.maxLedger);
  }
  if (extra?.minAccountSequence) {
    builder.setMinAccountSequence(extra.minAccountSequence);
  }
  if (extra?.minAccountSequenceAge !== undefined) {
    builder.setMinAccountSequenceAge(extra.minAccountSequenceAge);
  }
  if (extra?.minAccountSequenceLedgerGap !== undefined) {
    builder.setMinAccountSequenceLedgerGap(extra.minAccountSequenceLedgerGap);
  }
  return builder.build();
}

function options(overrides: Record<string, unknown> = {}) {
  return {
    network: { identifier: 'testnet', passphrase: Networks.TESTNET },
    networkSnapshot: {
      networkIdentifier: 'testnet',
      networkPassphrase: Networks.TESTNET,
      currentTimestamp: NOW,
      currentLedgerSequence: 500,
    },
    accountSequenceSnapshot: {
      sequence: '100',
      sequenceAgeSeconds: 100,
      sequenceLedger: 450,
    },
    ...overrides,
  };
}

describe('precondition safety audit', () => {
  it('decodes source, sequence, format, and precondition type', () => {
    const transaction = buildTransaction(NOW - 10, NOW + 100);
    const decoded = decodeTransactionEnvelope(transaction, Networks.TESTNET);

    expect(decoded.sourceAccount).toBe(SOURCE.publicKey());
    expect(decoded.sequenceNumber).toBe('101');
    expect(decoded.transactionFormat).toBe('v1');
    expect(decoded.preconditionType).toBe('time');
  });

  it('reports no preconditions for a precondNone envelope', () => {
    const transaction = buildTransaction(NOW - 10, NOW + 100);
    const envelope = transaction.toEnvelope();
    envelope.v1().tx().cond(xdr.Preconditions.precondNone());

    const report = auditTransaction(envelope, options());

    expect(report.preconditionType).toBe('none');
    expect(report.overallSafety).toBe('safe');
  });

  it('accepts valid time bounds', () => {
    const report = auditTransaction(
      buildTransaction(NOW - 10, NOW + 100),
      options({ policy: { expirationWarningThresholdSeconds: 0 } }),
    );

    expect(report.overallSafety).toBe('safe');
  });

  it('detects expired and future time bounds', () => {
    const expired = auditTransaction(buildTransaction(NOW - 100, NOW - 1), options());
    const future = auditTransaction(buildTransaction(NOW + 1, NOW + 100), options());

    expect(expired.validationFindings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'expired' })]),
    );
    expect(future.validationFindings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'not-yet-valid' })]),
    );
  });

  it('warns at the configurable expiration threshold', () => {
    const report = auditTransaction(
      buildTransaction(NOW - 10, NOW + 20),
      options({
        policy: { expirationWarningThresholdSeconds: 30 },
      }),
    );

    expect(report.validationFindings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'approaching-expiration' })]),
    );
    expect(report.overallSafety).toBe('warning');
  });

  it('detects ledger bounds and sequence preconditions', () => {
    const report = auditTransaction(
      buildTransaction(NOW - 10, NOW + 100, {
        ledgerBounds: { minLedger: 501, maxLedger: 600 },
        minAccountSequence: '101',
        minAccountSequenceAge: 120,
        minAccountSequenceLedgerGap: 60,
      }),
      options(),
    );

    expect(report.validationFindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'minimum-ledger-not-reached' }),
        expect.objectContaining({ code: 'minimum-sequence-age-not-reached' }),
        expect.objectContaining({
          code: 'minimum-sequence-ledger-gap-not-reached',
        }),
      ]),
    );
  });

  it('reports missing snapshots and strict-mode rejection', () => {
    const report = auditTransaction(buildTransaction(NOW - 10, NOW + 100), {
      network: { identifier: 'testnet', passphrase: Networks.TESTNET },
      policy: { strict: true },
    });

    expect(report.unverifiableConditions).toContain('current timestamp');
    expect(report.unverifiableConditions).toContain('account sequence snapshot');
    expect(report.overallSafety).toBe('unsafe');
  });

  it('returns a structured malformed-XDR report', () => {
    const report = auditTransaction('not-xdr', options());

    expect(report.overallSafety).toBe('unsafe');
    expect(report.decodeError).toContain('Unable to decode');
    expect(report.validationFindings[0].code).toBe('decode-error');
  });

  it('generates JSON and human-readable reports', () => {
    const report = auditTransaction(buildTransaction(NOW - 10, NOW + 100), options());

    expect(JSON.parse(formatSafetyReport(report, 'json'))).toEqual(report);
    expect(formatSafetyReport(report, 'human')).toContain('Overall safety');
  });
});
