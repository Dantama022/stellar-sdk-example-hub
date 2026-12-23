/**
 * Runnable offline demonstration for ISSUE-479:
 * 1. Competing workers attempt simultaneous lock acquisition (only one wins).
 * 2. Winner renews lease, performs a fenced state update, and stalls without releasing.
 * 3. Lock expires; recovery assigns a new owner with a higher fencing token.
 * 4. New owner commits state with token 2.
 * 5. Paused stale worker resumes with token 1 and is rejected at the resource.
 * 6. Duplicate operation is blocked by the idempotency guard.
 * 7. Prints structured diagnostics JSON and summary.
 *
 * Run: npx ts-node examples/workflow-distributed-locking/index.ts
 */
import { buildLockDiagnosticsReport, formatLockDiagnosticsText } from './diagnostics';
import { FencedWorkflowStateStore } from './fencing-token';
import { WorkflowLockManager } from './lock-manager';
import { InMemoryLockStore, createDeterministicClock } from './lock-store';
import { WorkflowWorkerCoordinator } from './worker-coordinator';

export * from './types';
export * from './lock-model';
export * from './fencing-token';
export * from './lock-store';
export * from './acquisition';
export * from './renewal';
export * from './release';
export * from './recovery';
export * from './lock-manager';
export * from './worker-coordinator';
export * from './diagnostics';

export async function runDistributedLockingDemo(): Promise<string> {
  const clock = createDeterministicClock(Date.parse('2026-12-23T08:00:00.000Z'));
  const store = new InMemoryLockStore(clock);
  const stateStore = new FencedWorkflowStateStore((wfId) =>
    store.inspectActiveOwner(wfId),
  );
  const lockManager = new WorkflowLockManager(store, async (ms) => {
    clock.advanceMs(ms);
  });
  const coordinator = new WorkflowWorkerCoordinator(lockManager, stateStore);
  const workflowId = 'wf-payment-2026-001';

  // 1. Worker A acquires lock and simulates a crash/pause before releasing.
  const acquireA = await lockManager.acquire(workflowId, 'worker-a', {
    leaseDurationMs: 10_000,
    reason: 'Initial transaction preparation',
  });
  if (!acquireA.acquired) {
    throw new Error(`Expected worker-a to acquire lock: ${acquireA.detail}`);
  }
  const staleLeaseA = acquireA.lease;

  // 2. Worker B competes simultaneously and is blocked by the active lock.
  const blockedB = await lockManager.acquire(workflowId, 'worker-b', {
    leaseDurationMs: 10_000,
  });

  // 3. Worker A renews once, then stalls past expiry.
  const renewA = await lockManager.renew(staleLeaseA, { leaseDurationMs: 10_000 });
  clock.advanceMs(16_000);

  // 4. Recovery detects expired/abandoned lock and grants token 2 to worker-b.
  const expired = await lockManager.detectExpired(5_000);
  const recoveredB = await lockManager.recover(workflowId, 'worker-b', {
    leaseDurationMs: 10_000,
  });
  if (!recoveredB.recovered) {
    throw new Error(`Expected worker-b recovery to succeed: ${recoveredB.detail}`);
  }

  // 5. Worker B updates protected state with token 2.
  const commitB = stateStore.applyUpdate({
    workflowId,
    ownerId: 'worker-b',
    fencingToken: recoveredB.lease.fencingToken,
    operationId: 'op-submit-tx',
    stage: 'submitted',
    timestampMs: clock.nowMs(),
    payload: { mockTxHash: '0xmock-hash-001' },
  });

  // 6. Stale Worker A resumes with token 1 -> rejected by protected resource.
  const staleWriteA = stateStore.applyUpdate({
    workflowId,
    ownerId: 'worker-a',
    fencingToken: staleLeaseA.fencingToken,
    operationId: 'op-prepare-tx',
    stage: 'preparing',
    timestampMs: clock.nowMs(),
  });

  // Release worker-b cleanly, then verify coordinator idempotency guard.
  await lockManager.release(recoveredB.lease, { reason: 'submission_recorded' });
  await coordinator.executeProtectedOperation({
    workflowId: 'wf-payment-2026-002',
    workerId: 'worker-c',
    operationId: 'op-audit-record',
    stage: 'audited',
    execute: async () => ({ result: 'ok' }),
  });
  const duplicateC = await coordinator.executeProtectedOperation({
    workflowId: 'wf-payment-2026-002',
    workerId: 'worker-c',
    operationId: 'op-audit-record',
    stage: 'audited',
    execute: async () => ({ result: 'should-not-run' }),
  });

  const report = await buildLockDiagnosticsReport('dlr-2026-12-23-001', store, stateStore);
  return [
    `blockedB.acquired=${blockedB.acquired} (${!blockedB.acquired ? blockedB.reason : ''})`,
    `renewA.renewed=${renewA.renewed}`,
    `expiredDetected=${expired.length} (abandoned=${expired[0]?.isAbandoned ?? false})`,
    `commitB.accepted=${commitB.accepted} (token=${recoveredB.lease.fencingToken})`,
    `staleWriteA.accepted=${staleWriteA.accepted} (${!staleWriteA.accepted ? staleWriteA.reason : ''})`,
    `duplicateC.status=${duplicateC.status}`,
    '',
    formatLockDiagnosticsText(report),
  ].join('\n');
}

if (require.main === module) {
  runDistributedLockingDemo()
    .then((output) => console.log(output))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}