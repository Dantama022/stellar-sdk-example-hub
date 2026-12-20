import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { ApprovalManager } from './approval-manager';
import { formatApprovalReportAsConsole, generateApprovalAuditReport } from './audit-report';
import { evaluateAuthorizationReadiness } from './readiness-evaluator';
import { validateSubmittedSignatures } from './signature-validator';
import { inspectTransactionForAuthorization } from './transaction-inspector';
import { AccountAuthConfig, ApprovalWorkflowConfig } from './types';
import { validateWorkflowConfig } from './workflow-config';

export * from './types';
export * from './workflow-config';
export * from './transaction-inspector';
export * from './participant-manager';
export * from './approval-manager';
export * from './signature-validator';
export * from './readiness-evaluator';
export * from './audit-report';

export function runDemo(): void {
  const signer1 = Keypair.random();
  const signer2 = Keypair.random();
  const destination = Keypair.random();

  const tx = new TransactionBuilder(new Account(signer1.publicKey(), '10'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destination.publicKey(),
        asset: Asset.native(),
        amount: '50.0000000',
      }),
    )
    .setTimeout(300)
    .build();

  const accountAuth: AccountAuthConfig = {
    accountId: signer1.publicKey(),
    signers: [
      { publicKey: signer1.publicKey(), weight: 1 },
      { publicKey: signer2.publicKey(), weight: 1 },
    ],
    thresholds: { low: 1, med: 2, high: 2 },
  };

  const config: ApprovalWorkflowConfig = validateWorkflowConfig({
    version: '1.0.0',
    name: 'treasury-2-of-2',
    sourceAccounts: [signer1.publicKey()],
    participants: [
      { id: 'alice', role: 'approver', canApprove: true },
      { id: 'bob', role: 'approver', canApprove: true },
    ],
    requiredApprovals: 2,
    expirationSeconds: 3600,
    allowedNetworks: ['testnet'],
  });

  const inspected = inspectTransactionForAuthorization(tx.toXDR(), Networks.TESTNET, accountAuth);
  const manager = new ApprovalManager(config);
  let request = manager.createRequest(inspected, 'Send 50 XLM on Testnet');
  request = manager.recordDecision(request, 'alice', 'approve', inspected.envelopeFingerprint);
  request = manager.recordDecision(request, 'bob', 'approve', inspected.envelopeFingerprint);

  // Signatures are assumed to be collected externally; we verify them cryptographically here.
  const txHash = tx.hash();
  const sigSummary = validateSubmittedSignatures(
    tx.toXDR(),
    Networks.TESTNET,
    [
      {
        signerPublicKey: signer1.publicKey(),
        signatureBase64: signer1.sign(txHash).toString('base64'),
      },
      {
        signerPublicKey: signer2.publicKey(),
        signatureBase64: signer2.sign(txHash).toString('base64'),
      },
    ],
    accountAuth,
    inspected.requiredWeight ?? 2,
  );

  const readiness = evaluateAuthorizationReadiness(
    config,
    request,
    sigSummary,
    inspected.envelopeFingerprint,
    Networks.TESTNET,
  );

  console.log(
    formatApprovalReportAsConsole(generateApprovalAuditReport(request, sigSummary, readiness)),
  );
}

if (require.main === module) {
  runDemo();
}
