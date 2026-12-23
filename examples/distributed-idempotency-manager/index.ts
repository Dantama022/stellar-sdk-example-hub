/**
 * Runnable offline demonstration for ISSUE-480:
 * 1. Executes an idempotent payment workflow & returns cached result on repeat.
 * 2. Rejects key reuse with altered request parameters (fingerprint mismatch).
 * 3. Handles an ambiguous tx submission timeout without resubmitting.
 * 4. Reconciles via mock Horizon adapter and resolves to confirmed completion.
 * 5. Protects unresolved records from premature retention deletion.
 * 6. Prints structured diagnostics summary.
 *
 * Run: npx ts-node examples/distributed-idempotency-manager/index.ts
 */
import {
  InMemoryLockStore,
  WorkflowLockManager,
  createDeterministicClock,
} from '../workflow-distributed-locking';
import { formatIdempotencyDiagnosticsText } from './diagnostics';
import { DistributedIdempotencyManager } from './idempotency-manager';
import { InMemoryIdempotencyStore } from './idempotency-store';
import { MockStellarSubmissionReconciler } from './submission-reconciler';

export * from './types';
export * from './idempotency-key';
export * from './request-fingerprint';
export * from './idempotency-record';
export * from './idempotency-store';
export * from './retry-manager';
export * from './submission-reconciler';
export * from './result-handler';
export * from './execution-coordinator';
export * from './diagnostics';
export * from './idempotency-manager';

export async function runDistributedIdempotencyDemo(): Promise<string> {
  const clock = createDeterministicClock(Date.parse('2026-12-23T09:00:00.000Z'));
  const lockStore = new InMemoryLockStore(clock);
  const lockManager = new WorkflowLockManager(lockStore);
  const idemStore = new InMemoryIdempotencyStore(clock);
  const reconciler = new MockStellarSubmissionReconciler('horizon');
  const manager = new DistributedIdempotencyManager(idemStore, {
    lockManager,
    reconciler,
  });

  // 1. General idempotent operation & duplicate reuse.
  const firstOp = await manager.execute(
    {
      workflowId: 'wf-payout-101',
      operationId: 'record-approval',
      scope: 'workflow',
      workerId: 'worker-a',
      payload: { amount: '50.00', asset: 'USDC', destination: 'G...DEMO1' },
    },
    async () => ({ approved: true, approvalId: 'apr-001' }),
  );
  const repeatedOp = await manager.execute(
    {
      workflowId: 'wf-payout-101',
      operationId: 'record-approval',
      scope: 'workflow',
      workerId: 'worker-b',
      payload: { destination: 'G...DEMO1', asset: 'USDC', amount: '50.00' },
    },
    async () => ({ approved: false, approvalId: 'should-not-run' }),
  );

  // 2. Conflicting reuse of same key with altered amount.
  const conflictOp = await manager.execute(
    {
      workflowId: 'wf-payout-101',
      operationId: 'record-approval',
      scope: 'workflow',
      workerId: 'worker-b',
      payload: { amount: '500.00', asset: 'USDC', destination: 'G...DEMO1' },
    },
    async () => ({ approved: true }),
  );

  // 3. Transaction submission experiences network timeout -> outcome_unknown.
  const txHash = '0xmock-tx-hash-2026-999';
  const ambiguous = await manager.executeTransaction(
    {
      workflowId: 'wf-payout-102',
      operationId: 'submit-payment',
      scope: 'transaction_submission',
      workerId: 'worker-a',
      payload: { amount: '125.00', asset: 'XLM', destination: 'G...DEMO2' },
    },
    {
      prepare: async () => ({
        txHash,
        protocol: 'horizon',
        network: 'testnet',
      }),
      submit: async (prepared) => ({
        outcome: 'timeout_or_ambiguous',
        txHash: prepared.txHash,
        detail: 'Simulated HTTP 504 gateway timeout during submit.',
      }),
    },
  );

  // Attempt blind retry -> blocked until reconciled.
  const blockedRetry = await manager.executeTransaction(
    {
      workflowId: 'wf-payout-102',
      operationId: 'submit-payment',
      scope: 'transaction_submission',
      workerId: 'worker-b',
      payload: { amount: '125.00', asset: 'XLM', destination: 'G...DEMO2' },
    },
    {
      prepare: async () => ({ txHash: '0xnew-should-not-run', protocol: 'horizon', network: 'testnet' }),
      submit: async (p) => ({ outcome: 'confirmed', txHash: p.txHash, ledger: 1 }),
    },
  );

  // 4. Advance beyond retention window while still outcome_unknown -> protected.
  clock.advanceMs(25 * 60 * 60 * 1000);
  const cleanup = await manager.cleanupExpired();

  // 5. Reconcile via mock Horizon lookup -> confirmed on ledger 54321000.
  reconciler.setLookupResponse(txHash, 'testnet', {
    status: 'confirmed',
    txHash,
    ledger: 54_321_000,
    resultCode: 'tx_success',
  });
  const reconciled = await manager.reconcile(ambiguous.idempotencyKey, 'reconciler-job');

  const report = await manager.diagnostics('dim-2026-12-23-001');
  return [
    `firstOp=${firstOp.kind} (reused=${firstOp.reused})`,
    `repeatedOp=${repeatedOp.kind} (reused=${repeatedOp.reused})`,
    `conflictOp=${conflictOp.kind}`,
    `ambiguous=${ambiguous.kind} (autoResubmit=${ambiguous.allowAutomaticResubmission})`,
    `blockedRetry=${blockedRetry.kind} (requiresReconciliation=${blockedRetry.requiresReconciliation})`,
    `cleanupDeleted=${cleanup.deletedKeys.length}, protectedUnresolved=${cleanup.protectedUnresolvedKeys.length}`,
    `reconciled=${reconciled.status} (submission=${reconciled.submissionState})`,
    '',
    formatIdempotencyDiagnosticsText(report),
  ].join('\n');
}

if (require.main === module) {
  runDistributedIdempotencyDemo()
    .then((output) => console.log(output))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}