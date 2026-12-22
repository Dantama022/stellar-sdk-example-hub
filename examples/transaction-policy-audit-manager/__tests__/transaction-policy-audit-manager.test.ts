import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { evaluateTransactionBeforeSigning } from '../../transaction-policy-engine/decision-engine';
import { TransactionPolicy } from '../../transaction-policy-engine/types';
import {
  diffPolicyVersions,
  EvaluationHistoryManager,
  generateAuditReport,
  InMemoryPolicyStore,
  PolicyRollbackManager,
  PolicyVersionError,
  PolicyVersionManager,
  RollbackError,
  verifyPolicyIntegrity,
} from '../index';

describe('transaction-policy-audit-manager', () => {
  const v1Policy: TransactionPolicy = {
    version: '1.0.0',
    name: 'policy',
    rules: [{ id: 'max-xlm', type: 'max_payment_amount', asset: 'native', maxAmount: '10' }],
  };

  const v2Policy: TransactionPolicy = {
    version: '2.0.0',
    name: 'policy',
    rules: [
      { id: 'max-xlm', type: 'max_payment_amount', asset: 'native', maxAmount: '100' },
      { id: 'max-fee', type: 'max_fee', maxFeeStroops: '500' },
    ],
  };

  it('prevents overwriting existing policy versions', () => {
    const store = new InMemoryPolicyStore();
    const mgr = new PolicyVersionManager(store);
    mgr.registerVersion(v1Policy);
    expect(() => mgr.registerVersion(v1Policy)).toThrow(PolicyVersionError);
  });

  it('detects added and modified rules between versions', () => {
    const store = new InMemoryPolicyStore();
    const mgr = new PolicyVersionManager(store);
    const r1 = mgr.registerVersion(v1Policy);
    const r2 = mgr.registerVersion(v2Policy);
    const diff = diffPolicyVersions(r1, r2);
    expect(diff.changes.map((c) => `${c.changeType}:${c.ruleId}`)).toEqual(
      expect.arrayContaining(['modified:max-xlm', 'added:max-fee']),
    );
  });

  it('detects tampered policy content via SHA-256 integrity check', () => {
    const store = new InMemoryPolicyStore();
    const mgr = new PolicyVersionManager(store);
    const r1 = mgr.registerVersion(v1Policy);
    expect(verifyPolicyIntegrity(r1).valid).toBe(true);
    const tampered = { ...r1, policy: { ...r1.policy, name: 'tampered' } };
    expect(verifyPolicyIntegrity(tampered).valid).toBe(false);
  });

  it('reproduces historical evaluation and supports confirmed rollback preserving history', () => {
    const store = new InMemoryPolicyStore();
    const versions = new PolicyVersionManager(store);
    const history = new EvaluationHistoryManager(store);
    const rollbacks = new PolicyRollbackManager(store);

    const r1 = versions.registerVersion(v1Policy);
    versions.registerVersion(v2Policy, { setActive: true });

    const src = Keypair.random();
    const dst = Keypair.random();
    const tx = new TransactionBuilder(new Account(src.publicKey(), '1'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: dst.publicKey(),
          asset: Asset.native(),
          amount: '5.0000000',
        }),
      )
      .setTimeout(300)
      .build();

    const evalReport = evaluateTransactionBeforeSigning(tx.toXDR(), Networks.TESTNET, r1.policy);
    const rec = history.recordEvaluation(evalReport, r1.versionId, r1.contentHash, {
      envelopeXdr: tx.toXDR(),
      networkPassphrase: Networks.TESTNET,
    });

    const repro = history.reproduceEvaluation(rec.recordId);
    expect(repro.mode).toBe('exact_match');

    expect(() => rollbacks.rollbackTo('1.0.0', { confirmed: false })).toThrow(RollbackError);
    rollbacks.rollbackTo('1.0.0', { confirmed: true, reason: 'revert' });
    expect(versions.getActiveVersion()?.versionId).toBe('1.0.0');
    expect(versions.getVersion('2.0.0')).not.toBeNull();

    const report = generateAuditReport(store, [repro]);
    expect(report.rollbacks).toHaveLength(1);
    expect(report.inconsistencies).toHaveLength(0);
  });
});
