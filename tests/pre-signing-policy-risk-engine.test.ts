import fs from 'fs';
import path from 'path';
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_TRANSACTION_POLICY,
  TransactionPolicy,
  evaluateTransactionPolicy,
  inspectTransactionForPolicy,
  run,
} from '../src/examples/325-pre-signing-policy-risk-engine';

describe('325-pre-signing-policy-risk-engine (ISSUE-451)', () => {
  const source = Keypair.random().publicKey();
  const safeDest = Keypair.random().publicKey();
  const restrictedDest = Keypair.random().publicKey();

  const basePolicy: TransactionPolicy = {
    ...DEFAULT_TRANSACTION_POLICY,
    restrictedDestinations: [restrictedDest],
    maxFeeStroops: 50_000n,
    warnFeeStroops: 10_000n,
    reviewPaymentAmountThreshold: 1_000,
  };

  it('classifies a normal compliant payment as LOW without signing or submitting', () => {
    const tx = new TransactionBuilder(new Account(source, '1'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: safeDest,
          asset: Asset.native(),
          amount: '50.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    const report = evaluateTransactionPolicy(tx, Networks.TESTNET, basePolicy);
    expect(report.assessment).toBe('LOW');
    expect(report.blockingViolations).toHaveLength(0);
    expect(report.warnings).toHaveLength(0);
    expect(report.signed).toBe(false);
    expect(report.submitted).toBe(false);
    expect(tx.signatures).toHaveLength(0);
    expect(report.disclaimer).toContain('NOT proof');
  });

  it('blocks restricted destinations, excessive fees, and disallowed operation types', () => {
    const restrictedTx = new TransactionBuilder(new Account(source, '2'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: restrictedDest,
          asset: Asset.native(),
          amount: '5.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    const restrictedReport = evaluateTransactionPolicy(restrictedTx, Networks.TESTNET, basePolicy);
    expect(restrictedReport.assessment).toBe('BLOCKED');
    expect(
      restrictedReport.blockingViolations.some((v) => v.code === 'RESTRICTED_DESTINATION'),
    ).toBe(true);

    const highFeeTx = new TransactionBuilder(new Account(source, '3'), {
      fee: '200000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: safeDest,
          asset: Asset.native(),
          amount: '5.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    const feeReport = evaluateTransactionPolicy(highFeeTx, Networks.TESTNET, basePolicy);
    expect(feeReport.assessment).toBe('BLOCKED');
    expect(feeReport.blockingViolations.some((v) => v.code === 'EXCESSIVE_FEE')).toBe(true);

    const mergeTx = new TransactionBuilder(new Account(source, '4'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.accountMerge({ destination: safeDest }))
      .setTimeout(300)
      .build();

    const mergeReport = evaluateTransactionPolicy(mergeTx, Networks.TESTNET, basePolicy);
    expect(mergeReport.assessment).toBe('BLOCKED');
    expect(mergeReport.blockingViolations.some((v) => v.code === 'DISALLOWED_OPERATION_TYPE')).toBe(
      true,
    );
  });

  it('flags sensitive account-management operations and high amounts as REVIEW_REQUIRED with human approvals', () => {
    const tx = new TransactionBuilder(new Account(source, '5'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.setOptions({ highThreshold: 3, masterWeight: 1 }))
      .addOperation(
        Operation.payment({
          destination: safeDest,
          asset: Asset.native(),
          amount: '2500.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    const report = evaluateTransactionPolicy(tx, Networks.TESTNET, basePolicy);
    expect(report.assessment).toBe('REVIEW_REQUIRED');
    expect(report.blockingViolations).toHaveLength(0);
    expect(report.warnings.some((w) => w.code === 'SENSITIVE_OPERATION_REVIEW')).toBe(true);
    expect(report.warnings.some((w) => w.code === 'LARGE_AMOUNT_REVIEW')).toBe(true);
    expect(report.requiredHumanApprovals.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces custom source-account and destination allowlists and rejects malformed XDR', () => {
    const otherSource = Keypair.random().publicKey();
    const otherDest = Keypair.random().publicKey();
    const strictPolicy: TransactionPolicy = {
      ...basePolicy,
      allowedSourceAccounts: [source],
      allowedDestinations: [safeDest],
    };

    const tx = new TransactionBuilder(new Account(source, '6'), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          source: otherSource,
          destination: otherDest,
          asset: Asset.native(),
          amount: '1.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    const report = evaluateTransactionPolicy(tx.toXDR(), Networks.TESTNET, strictPolicy);
    expect(report.assessment).toBe('BLOCKED');
    expect(report.blockingViolations.some((v) => v.code === 'UNEXPECTED_OP_SOURCE_ACCOUNT')).toBe(
      true,
    );
    expect(report.blockingViolations.some((v) => v.code === 'DESTINATION_NOT_ALLOWLISTED')).toBe(
      true,
    );

    expect(() => inspectTransactionForPolicy('bad-xdr', Networks.TESTNET)).toThrow(
      /Unable to parse transaction XDR/,
    );
    expect(() => inspectTransactionForPolicy('', Networks.TESTNET)).toThrow(/non-empty string/);
  });

  it('runs the CLI demo cleanly in JSON mode and is registered in catalog.ts', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      const parsed = JSON.parse(String(logSpy.mock.calls[0][0]));
      expect(parsed.mode).toBe('offline_read_only_policy_engine');
      expect(parsed.scenarios.normalPayment).toBe('LOW');
      expect(parsed.scenarios.restrictedDestination.assessment).toBe('BLOCKED');
      expect(parsed.scenarios.excessiveFee.assessment).toBe('BLOCKED');
      expect(parsed.scenarios.sensitiveSetOptions.assessment).toBe('REVIEW_REQUIRED');
      expect(parsed.scenarios.disallowedAccountMerge.assessment).toBe('BLOCKED');
      expect(parsed.scenarios.largeAmountApproval.assessment).toBe('REVIEW_REQUIRED');
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('325-pre-signing-policy-risk-engine');
  });
});
