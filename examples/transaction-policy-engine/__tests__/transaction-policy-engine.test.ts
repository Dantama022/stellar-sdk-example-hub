import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  evaluateTransactionBeforeSigning,
  loadPolicyFromObject,
  PolicyConfigurationError,
  TransactionPolicy,
} from '../index';

function buildPaymentTx(
  source: Keypair,
  destination: Keypair,
  amount: string,
  asset: Asset = Asset.native(),
  fee = '100',
  networkPassphrase = Networks.TESTNET,
) {
  const account = new Account(source.publicKey(), '10');
  return new TransactionBuilder(account, { fee, networkPassphrase })
    .addOperation(Operation.payment({ destination: destination.publicKey(), asset, amount }))
    .setTimeout(300)
    .build();
}

describe('transaction-policy-engine', () => {
  const source = Keypair.random();
  const dest = Keypair.random();
  const issuer = Keypair.random();
  const usdc = new Asset('USDC', issuer.publicKey());

  const basePolicy: TransactionPolicy = {
    version: '1.0.0',
    name: 'test-policy',
    rules: [
      { id: 'net', type: 'network_restriction', allowedNetworks: ['testnet'] },
      { id: 'src', type: 'allowed_source_accounts', accounts: [source.publicKey()] },
      { id: 'dst', type: 'approved_destinations', accounts: [dest.publicKey()] },
      { id: 'assets', type: 'allowed_assets', assets: ['native', `USDC:${issuer.publicKey()}`] },
      { id: 'max-xlm', type: 'max_payment_amount', asset: 'native', maxAmount: '50.0000000' },
      { id: 'ops', type: 'permitted_operations', operations: ['payment'] },
      { id: 'fee', type: 'max_fee', maxFeeStroops: '1000' },
    ],
  };

  it('rejects invalid policy configuration', () => {
    expect(() => loadPolicyFromObject({ version: '', name: '', rules: [] })).toThrow(
      PolicyConfigurationError,
    );
  });

  it('allows a compliant transaction', () => {
    const tx = buildPaymentTx(source, dest, '20.0000000');
    const report = evaluateTransactionBeforeSigning(tx.toXDR(), Networks.TESTNET, basePolicy);
    expect(report.decision).toBe('allow');
    expect(report.failedChecks).toHaveLength(0);
  });

  it('denies transactions violating amount, fee, and network rules simultaneously', () => {
    const tx = buildPaymentTx(source, dest, '120.0000000', Asset.native(), '5000', Networks.PUBLIC);
    const report = evaluateTransactionBeforeSigning(tx.toXDR(), Networks.PUBLIC, basePolicy);
    expect(report.decision).toBe('deny');
    expect(report.failedChecks.map((r) => r.ruleId)).toEqual(
      expect.arrayContaining(['net', 'max-xlm', 'fee']),
    );
  });

  it('handles manual_review and warn severities', () => {
    const policy: TransactionPolicy = {
      ...basePolicy,
      rules: [
        ...basePolicy.rules,
        {
          id: 'warn-fee',
          type: 'max_fee',
          maxFeeStroops: '50',
          severity: 'warn',
        },
        {
          id: 'manual-auth',
          type: 'required_auth_threshold',
          minSignatures: 1,
          onViolation: 'manual_review',
        },
      ],
    };
    const tx = buildPaymentTx(source, dest, '10.0000000', usdc);
    const report = evaluateTransactionBeforeSigning(tx.toXDR(), Networks.TESTNET, policy);
    expect(report.decision).toBe('manual_review');
    expect(report.warningChecks.map((w) => w.ruleId)).toContain('warn-fee');
    expect(report.manualReviewChecks.map((m) => m.ruleId)).toContain('manual-auth');
  });

  it('fails closed on malformed XDR', () => {
    const report = evaluateTransactionBeforeSigning('NOT_VALID_XDR', Networks.TESTNET, basePolicy);
    expect(report.decision).toBe('deny');
    expect(report.errors.length).toBeGreaterThan(0);
  });
});
