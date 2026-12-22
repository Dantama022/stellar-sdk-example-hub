import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { evaluateTransactionBeforeSigning } from '../transaction-policy-engine/decision-engine';
import { TransactionPolicy } from '../transaction-policy-engine/types';
import { EvaluationHistoryManager } from './evaluation-history';
import { InMemoryPolicyStore } from './policy-store';
import { PolicyVersionManager } from './policy-version-manager';
import { formatAuditReportAsConsole, generateAuditReport } from './report-generator';
import { PolicyRollbackManager } from './rollback-manager';

export * from './types';
export * from './integrity-verifier';
export * from './policy-store';
export * from './policy-version-manager';
export * from './policy-diff';
export * from './evaluation-history';
export * from './rollback-manager';
export * from './report-generator';

export function runDemo(): void {
  const store = new InMemoryPolicyStore();
  const versions = new PolicyVersionManager(store);
  const history = new EvaluationHistoryManager(store);
  const rollbacks = new PolicyRollbackManager(store);

  const policyV1: TransactionPolicy = {
    version: '1.0.0',
    name: 'treasury-policy',
    rules: [
      { id: 'net', type: 'network_restriction', allowedNetworks: ['testnet'] },
      { id: 'max-xlm', type: 'max_payment_amount', asset: 'native', maxAmount: '50.0000000' },
    ],
  };

  const policyV2: TransactionPolicy = {
    version: '2.0.0',
    name: 'treasury-policy',
    rules: [
      { id: 'net', type: 'network_restriction', allowedNetworks: ['testnet'] },
      { id: 'max-xlm', type: 'max_payment_amount', asset: 'native', maxAmount: '250.0000000' },
      { id: 'max-fee', type: 'max_fee', maxFeeStroops: '1000' },
    ],
  };

  const v1 = versions.registerVersion(policyV1, { description: 'Initial strict limit' });
  versions.registerVersion(policyV2, {
    description: 'Raised XLM limit and added max fee rule',
    setActive: true,
  });

  const source = Keypair.random();
  const destination = Keypair.random();
  const tx = new TransactionBuilder(new Account(source.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destination.publicKey(),
        asset: Asset.native(),
        amount: '30.0000000',
      }),
    )
    .setTimeout(300)
    .build();

  const evalReport = evaluateTransactionBeforeSigning(tx.toXDR(), Networks.TESTNET, v1.policy);
  const recorded = history.recordEvaluation(evalReport, v1.versionId, v1.contentHash, {
    envelopeXdr: tx.toXDR(),
    networkPassphrase: Networks.TESTNET,
  });

  const reproduction = history.reproduceEvaluation(recorded.recordId);
  rollbacks.rollbackTo(v1.versionId, { confirmed: true, reason: 'Demo rollback check' });

  const report = generateAuditReport(store, [reproduction]);
  console.log(formatAuditReportAsConsole(report));
}

if (require.main === module) {
  runDemo();
}
