import {
  buildLockDiagnosticsReport,
  formatLockDiagnosticsJson,
} from '../diagnostics';
import { FencedWorkflowStateStore } from '../fencing-token';
import { WorkflowLockManager } from '../lock-manager';
import { InMemoryLockStore, createDeterministicClock } from '../lock-store';
import { WorkflowWorkerCoordinator } from '../worker-coordinator';

describe('ISSUE-479 Fencing Tokens, Recovery, Faults & Coordinator', () => {
  test('issues monotonic fencing tokens, recovers abandoned locks, and rejects stale writes at resource', async () => {
    const clock = createDeterministicClock(5_000_000);
    const store = new InMemoryLockStore(clock);
    const stateStore = new FencedWorkflowStateStore((id) =>
      store.inspectActiveOwner(id),
    );
    const manager = new WorkflowLockManager(store);

    const acqA = await manager.acquire('wf-fence', 'worker-a', { leaseDurationMs: 5_000 });
    if (!acqA.acquired) throw new Error('Expected worker-a lock');
    expect(acqA.lease.fencingToken).toBe(1);

    // Simulate worker-a pausing beyond lease + abandon threshold.
    clock.advanceMs(12_000);
    const expired = await manager.detectExpired(5_000);
    expect(expired).toHaveLength(1);
    expect(expired[0].isAbandoned).toBe(true);

    // Recovery assigns strictly higher token and preserves history.
    const recovered = await manager.recover('wf-fence', 'worker-b', {
      leaseDurationMs: 5_000,
    });
    expect(recovered.recovered).toBe(true);
    if (!recovered.recovered) return;
    expect(recovered.previousOwnerId).toBe('worker-a');
    expect(recovered.previousFencingToken).toBe(1);
    expect(recovered.lease.fencingToken).toBe(2);
    expect(recovered.record.ownershipHistory.length).toBeGreaterThanOrEqual(3);

    // New owner commits state with token 2.
    const writeB = stateStore.applyUpdate({
      workflowId: 'wf-fence',
      ownerId: 'worker-b',
      fencingToken: 2,
      operationId: 'op-submit',
      stage: 'submitted',
      timestampMs: clock.nowMs(),
    });
    expect(writeB.accepted).toBe(true);

    // Stale worker A resumes with token 1 -> rejected at resource boundary.
    const staleA = stateStore.applyUpdate({
      workflowId: 'wf-fence',
      ownerId: 'worker-a',
      fencingToken: 1,
      operationId: 'op-stale',
      stage: 'overwritten',
      timestampMs: clock.nowMs(),
    });
    expect(staleA.accepted).toBe(false);
    if (!staleA.accepted) {
      expect(staleA.reason).toBe('stale_fencing_token');
    }
    expect(stateStore.getState('wf-fence')?.stage).toBe('submitted');
    expect(stateStore.getRejectedStaleOperations('wf-fence')).toBe(1);

    // Diagnostics report exposes structured JSON cleanly.
    const report = await buildLockDiagnosticsReport('dlr-test', store, stateStore);
    const parsed = JSON.parse(formatLockDiagnosticsJson(report));
    expect(parsed.totals.recoveredLockCount).toBe(1);
    expect(parsed.totals.rejectedStaleOperations).toBe(1);
    expect(parsed.workflows[0].ownershipHistoryCount).toBeGreaterThanOrEqual(3);
  });

  test('rejects stale worker with strictActiveLeaseCheck even before new owner writes', async () => {
    const clock = createDeterministicClock(6_000_000);
    const store = new InMemoryLockStore(clock);
    const stateStore = new FencedWorkflowStateStore((id) =>
      store.inspectActiveOwner(id),
    );
    const manager = new WorkflowLockManager(store);

    const acqA = await manager.acquire('wf-strict', 'worker-a', { leaseDurationMs: 2_000 });
    if (!acqA.acquired) throw new Error('Expected worker-a lock');

    clock.advanceMs(3_000);
    const staleCheck = stateStore.applyUpdate({
      workflowId: 'wf-strict',
      ownerId: 'worker-a',
      fencingToken: acqA.lease.fencingToken,
      operationId: 'op-late',
      stage: 'late-write',
      timestampMs: clock.nowMs(),
      requireActiveLeaseCheck: true,
    });
    expect(staleCheck.accepted).toBe(false);
    if (!staleCheck.accepted) {
      expect(staleCheck.reason).toBe('superseded_by_active_lock');
    }
  });

  test('handles storage unavailable and uncertain responses without assuming ownership or resubmitting', async () => {
    const clock = createDeterministicClock(7_000_000);
    const store = new InMemoryLockStore(clock);
    const manager = new WorkflowLockManager(store);

    store.setFaultInjection({ casMode: 'storage_uncertain', remainingFailures: 1 });
    const uncertainAcq = await manager.acquire('wf-fault', 'worker-a');
    expect(uncertainAcq.acquired).toBe(false);
    if (!uncertainAcq.acquired) {
      expect(uncertainAcq.reason).toBe('storage_uncertain');
      expect(uncertainAcq.allowAutomaticResubmission).toBe(false);
      expect(uncertainAcq.error?.outcomeUncertain).toBe(true);
    }

    // Store recovers; acquire succeeds, then renewal encounters storage_unavailable.
    const okAcq = await manager.acquire('wf-fault', 'worker-a', { leaseDurationMs: 5_000 });
    if (!okAcq.acquired) throw new Error('Expected acquire after recovery');

    store.setFaultInjection({ casMode: 'storage_unavailable', remainingFailures: 1 });
    const failedRenew = await manager.renew(okAcq.lease);
    expect(failedRenew.renewed).toBe(false);
    if (!failedRenew.renewed) {
      expect(failedRenew.reason).toBe('storage_unavailable');
      expect(failedRenew.mustHaltProtectedWork).toBe(true);
      expect(failedRenew.allowAutomaticResubmission).toBe(false);
    }
  });

  test('prevents duplicate execution via idempotency guard and never auto-resubmits on failures', async () => {
    const clock = createDeterministicClock(8_000_000);
    const store = new InMemoryLockStore(clock);
    const stateStore = new FencedWorkflowStateStore((id) =>
      store.inspectActiveOwner(id),
    );
    const manager = new WorkflowLockManager(store);
    const coordinator = new WorkflowWorkerCoordinator(manager, stateStore);

    let runs = 0;
    const first = await coordinator.executeProtectedOperation({
      workflowId: 'wf-coord',
      workerId: 'w1',
      operationId: 'op-1',
      stage: 'prepared',
      execute: async () => {
        runs += 1;
        return { result: 'tx-ready' };
      },
    });
    expect(first.status).toBe('completed');
    expect(runs).toBe(1);

    const second = await coordinator.executeProtectedOperation({
      workflowId: 'wf-coord',
      workerId: 'w2',
      operationId: 'op-1',
      stage: 'prepared',
      execute: async () => {
        runs += 1;
        return { result: 'should-not-run' };
      },
    });
    expect(second.status).toBe('skipped_duplicate');
    expect(second.previousResult).toBe('tx-ready');
    expect(second.allowAutomaticResubmission).toBe(false);
    expect(runs).toBe(1);

    // Failed worker operation keeps allowAutomaticResubmission false and releases lock cleanly.
    const failed = await coordinator.executeProtectedOperation({
      workflowId: 'wf-coord',
      workerId: 'w1',
      operationId: 'op-fail',
      stage: 'submitting',
      execute: async () => {
        throw new Error('ambiguous_network_timeout');
      },
    });
    expect(failed.status).toBe('operation_failed');
    expect(failed.allowAutomaticResubmission).toBe(false);
  });
});