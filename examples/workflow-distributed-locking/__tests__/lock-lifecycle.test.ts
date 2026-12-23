import { WorkflowLockManager } from '../lock-manager';
import { InMemoryLockStore, createDeterministicClock } from '../lock-store';
import { validateLockRecord } from '../lock-model';

describe('ISSUE-479 Lock Lifecycle (Acquisition, Renewal, Release)', () => {
  test('acquires exclusively, rejects competing worker, and validates lock records', async () => {
    const clock = createDeterministicClock(1_000_000);
    const store = new InMemoryLockStore(clock);
    const manager = new WorkflowLockManager(store, async (ms) => clock.advanceMs(ms));

    const acqA = await manager.acquire('wf-1', 'worker-a', { leaseDurationMs: 5_000 });
    expect(acqA.acquired).toBe(true);
    if (!acqA.acquired) return;
    expect(validateLockRecord(acqA.record).valid).toBe(true);
    expect(acqA.lease.fencingToken).toBe(1);

    const acqB = await manager.acquire('wf-1', 'worker-b', { leaseDurationMs: 5_000 });
    expect(acqB.acquired).toBe(false);
    if (acqB.acquired) return;
    expect(acqB.reason).toBe('lock_held');
    expect(acqB.currentOwnerId).toBe('worker-a');
    expect(acqB.allowAutomaticResubmission).toBe(false);
    expect(store.getMetrics('wf-1').acquisitionConflicts).toBe(1);
  });

  test('handles simultaneous acquisition attempts safely via atomic CAS', async () => {
    const clock = createDeterministicClock(2_000_000);
    const store = new InMemoryLockStore(clock);
    const manager = new WorkflowLockManager(store, async (ms) => clock.advanceMs(ms));

    const results = await Promise.all([
      manager.acquire('wf-race', 'w1', { leaseDurationMs: 10_000 }),
      manager.acquire('wf-race', 'w2', { leaseDurationMs: 10_000 }),
      manager.acquire('wf-race', 'w3', { leaseDurationMs: 10_000 }),
    ]);

    const winners = results.filter((r) => r.acquired);
    const losers = results.filter((r) => !r.acquired);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(2);
    expect(losers.every((l) => !l.acquired && l.allowAutomaticResubmission === false)).toBe(true);
  });

  test('supports valid renewal and rejects stale owner, wrong token, and expired renewals', async () => {
    const clock = createDeterministicClock(3_000_000);
    const store = new InMemoryLockStore(clock);
    const manager = new WorkflowLockManager(store);

    const acq = await manager.acquire('wf-renew', 'worker-a', { leaseDurationMs: 5_000 });
    if (!acq.acquired) throw new Error('Expected acquire');

    clock.advanceMs(2_000);
    const renewed = await manager.renew(acq.lease, { leaseDurationMs: 5_000 });
    expect(renewed.renewed).toBe(true);
    if (!renewed.renewed) return;
    expect(renewed.lease.renewalCount).toBe(1);
    expect(renewed.lease.expiresAtMs).toBe(3_007_000);

    // Wrong owner rejected.
    const wrongOwner = await manager.renew({ ...renewed.lease, ownerId: 'worker-b' });
    expect(wrongOwner.renewed).toBe(false);
    if (!wrongOwner.renewed) {
      expect(wrongOwner.reason).toBe('not_owner');
      expect(wrongOwner.mustHaltProtectedWork).toBe(true);
    }

    // Wrong fencing token rejected.
    const wrongToken = await manager.renew({ ...renewed.lease, fencingToken: 99 });
    expect(wrongToken.renewed).toBe(false);
    if (!wrongToken.renewed) {
      expect(wrongToken.reason).toBe('stale_fencing_token');
    }

    // Expired lease rejected and marked expired.
    clock.advanceMs(6_000);
    const expiredRenew = await manager.renew(renewed.lease);
    expect(expiredRenew.renewed).toBe(false);
    if (!expiredRenew.renewed) {
      expect(expiredRenew.reason).toBe('lock_expired');
    }
    expect(store.getMetrics('wf-renew').expiredLockCount).toBe(1);
  });

  test('enforces ownership on release and keeps repeated release idempotent', async () => {
    const clock = createDeterministicClock(4_000_000);
    const store = new InMemoryLockStore(clock);
    const manager = new WorkflowLockManager(store);

    const acq = await manager.acquire('wf-rel', 'worker-a', { leaseDurationMs: 5_000 });
    if (!acq.acquired) throw new Error('Expected acquire');

    const intruder = await manager.release({ ...acq.lease, ownerId: 'worker-b' });
    expect(intruder.released).toBe(false);
    if (!intruder.released) {
      expect(intruder.reason).toBe('not_owner');
    }

    const first = await manager.release(acq.lease, { reason: 'done' });
    expect(first.released).toBe(true);
    expect(first.alreadyReleased).toBe(false);

    const second = await manager.release(acq.lease, { reason: 'duplicate_call' });
    expect(second.released).toBe(true);
    expect(second.alreadyReleased).toBe(true);

    // Renewal after release fails.
    const postReleaseRenew = await manager.renew(acq.lease);
    expect(postReleaseRenew.renewed).toBe(false);
    if (!postReleaseRenew.renewed) {
      expect(postReleaseRenew.reason).toBe('lock_released');
    }
  });
});