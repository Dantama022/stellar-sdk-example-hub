import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { evaluateTransactionBeforeSigning } from './decision-engine';
import { formatReportAsConsole } from './report-generator';
import { TransactionPolicy } from './types';

export * from './types';
export * from './policy-validator';
export * from './policy-loader';
export * from './envelope-inspector';
export * from './rule-evaluator';
export * from './decision-engine';
export * from './report-generator';

export function runDemo(): void {
  const sourceKeypair = Keypair.random();
  const destinationKeypair = Keypair.random();
  const account = new Account(sourceKeypair.publicKey(), '100');

  // Build an unsigned transaction solely for demonstration (never signed or submitted).
  const tx = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destinationKeypair.publicKey(),
        asset: Asset.native(),
        amount: '25.0000000',
      }),
    )
    .setTimeout(300)
    .build();

  const policy: TransactionPolicy = {
    version: '1.0.0',
    name: 'treasury-testnet-policy',
    description: 'Baseline technical safeguards for Testnet payments.',
    rules: [
      { id: 'net-testnet', type: 'network_restriction', allowedNetworks: ['testnet'] },
      {
        id: 'src-allowlist',
        type: 'allowed_source_accounts',
        accounts: [sourceKeypair.publicKey()],
      },
      {
        id: 'dst-allowlist',
        type: 'approved_destinations',
        accounts: [destinationKeypair.publicKey()],
      },
      { id: 'asset-xlm', type: 'allowed_assets', assets: ['native'] },
      { id: 'max-xlm', type: 'max_payment_amount', asset: 'native', maxAmount: '100.0000000' },
      { id: 'max-fee', type: 'max_fee', maxFeeStroops: '1000' },
      { id: 'ops-payment-only', type: 'permitted_operations', operations: ['payment'] },
      {
        id: 'auth-threshold',
        type: 'required_auth_threshold',
        minSignatures: 1,
        onViolation: 'manual_review',
      },
    ],
  };

  const report = evaluateTransactionBeforeSigning(tx.toXDR(), Networks.TESTNET, policy);
  console.log(formatReportAsConsole(report));
}

if (require.main === module) {
  runDemo();
}
