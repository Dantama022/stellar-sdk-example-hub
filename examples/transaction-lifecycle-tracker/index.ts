import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { buildApprovalAndSignatureStatus } from './approval-tracker';
import { LifecycleAuditRecorder } from './audit-recorder';
import { monitorTransactionConfirmation } from './confirmation-monitor';
import { recordPreflightResult } from './preflight-tracker';
import { formatLifecycleReportAsConsole } from './report-generator';
import { recordSimulationResult } from './simulation-tracker';
import { SubmissionTracker } from './submission-tracker';
import { inspectLifecycleTransaction } from './transaction-inspector';
import { LifecycleReport } from './types';

export * from './types';
export * from './lifecycle-state-machine';
export * from './transaction-inspector';
export * from './preflight-tracker';
export * from './simulation-tracker';
export * from './approval-tracker';
export * from './submission-tracker';
export * from './confirmation-monitor';
export * from './audit-recorder';
export * from './report-generator';

export async function runDemo(): Promise<void> {
  const source = Keypair.random();
  const destination = Keypair.random();
  const tx = new TransactionBuilder(new Account(source.publicKey(), '10'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: destination.publicKey(),
        asset: Asset.native(),
        amount: '15.0000000',
      }),
    )
    .setTimeout(300)
    .build();

  const meta = inspectLifecycleTransaction(tx.toXDR(), Networks.TESTNET);
  const audit = new LifecycleAuditRecorder(meta.envelopeFingerprint);

  audit.transition('preflight_pending', 'demo', { message: 'Starting preflight checks' });
  const preflight = recordPreflightResult(
    meta.envelopeFingerprint,
    true,
    'Network, fee, and operation structure passed.',
  );
  audit.transition('preflight_passed', 'preflight-tracker');

  audit.transition('simulation_pending', 'demo');
  const simulation = recordSimulationResult(meta.envelopeFingerprint, 'unavailable', {
    diagnostics: 'Classic payment does not require Soroban simulation.',
  });
  audit.transition('simulation_passed', 'simulation-tracker', {
    message: 'Non-Soroban transaction marked simulation-exempt.',
  });

  audit.transition('awaiting_approval', 'approval-tracker');
  audit.transition('awaiting_signatures', 'approval-tracker', {
    message: 'Application approvals complete; awaiting Stellar signatures.',
  });
  const approvalAndSignatures = buildApprovalAndSignatureStatus({
    applicationApprovalsReceived: 2,
    applicationApprovalsRequired: 2,
    stellarWeightCollected: 2,
    stellarWeightRequired: 2,
    envelopeFingerprint: meta.envelopeFingerprint,
  });
  audit.transition('ready_for_submission', 'signature-validator');

  // Simulated external submission tracking (does not broadcast to Stellar).
  const submissions = new SubmissionTracker();
  submissions.recordAttempt({
    idempotencyKey: `submit-${meta.transactionHash.slice(0, 12)}`,
    status: 'accepted',
    retryable: false,
    transactionHash: meta.transactionHash,
    networkResponseSummary: 'Simulated external submission accepted.',
  });
  audit.transition('submitted', 'submission-tracker', {
    evidenceRef: meta.transactionHash,
  });

  const confirmation = await monitorTransactionConfirmation(
    async () => ({ kind: 'confirmed', ledger: 12345678, operationResultsSummary: ['payment_ok'] }),
    { maxAttempts: 2 },
  );
  audit.transition('confirmed', 'confirmation-monitor', {
    evidenceRef: `ledger:${confirmation.ledger}`,
  });

  const report: LifecycleReport = {
    transaction: meta,
    currentState: audit.getState(),
    transitions: audit.getHistory(),
    preflight,
    simulation,
    approvalAndSignatures,
    submissionAttempts: submissions.getAttempts(),
    confirmation,
    outstandingRequirements: [],
    errors: [],
    generatedAt: new Date().toISOString(),
  };

  console.log(formatLifecycleReportAsConsole(report));
}

if (require.main === module) {
  runDemo().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
