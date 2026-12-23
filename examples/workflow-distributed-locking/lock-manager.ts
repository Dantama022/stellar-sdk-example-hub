/**
 * High-level facade coordinating acquisition, renewal, release, inspection,
 * and abandoned-lock recovery over any LockStore adapter (ISSUE-479).
 */
import { acquireWorkflowLock } from './acquisition';
import { isLockActive } from './lock-model';
import { detectExpiredLocks, recoverAbandonedLock } from './recovery';
import { releaseWorkflowLock } from './release';
import { renewWorkflowLock } from './renewal';
import {
  AcquireLockOptions,
  AcquireLockResult,
  ExpiredLockReport,
  LockLease,
  LockRecoveryOptions,
  LockRecoveryResult,
  LockStore,
  ReadLockResult,
  ReleaseLockOptions,
  ReleaseLockResult,
  RenewLockOptions,
  RenewLockResult,
  SleepFn,
} from './types';

export class WorkflowLockManager {
  readonly store: LockStore;
  private readonly sleep?: SleepFn;

  constructor(store: LockStore, sleep?: SleepFn) {
    this.store = store;
    this.sleep = sleep;
  }

  acquire(
    workflowId: string,
    ownerId: string,
    options?: AcquireLockOptions,
  ): Promise<AcquireLockResult> {
    return acquireWorkflowLock(this.store, workflowId, ownerId, options, this.sleep);
  }

  renew(lease: LockLease, options?: RenewLockOptions): Promise<RenewLockResult> {
    return renewWorkflowLock(this.store, lease, options);
  }

  release(lease: LockLease, options?: ReleaseLockOptions): Promise<ReleaseLockResult> {
    return releaseWorkflowLock(this.store, lease, options);
  }

  detectExpired(abandonThresholdMs?: number): Promise<ExpiredLockReport[]> {
    return detectExpiredLocks(this.store, abandonThresholdMs);
  }

  recover(
    workflowId: string,
    newOwnerId: string,
    options?: LockRecoveryOptions,
  ): Promise<LockRecoveryResult> {
    return recoverAbandonedLock(this.store, workflowId, newOwnerId, options);
  }

  inspect(workflowId: string): Promise<ReadLockResult> {
    return this.store.getLock(workflowId);
  }

  async isOwnedAndActive(lease: LockLease): Promise<boolean> {
    const res = await this.store.getLock(lease.workflowId);
    if (res.status !== 'ok' || !res.record) {
      return false;
    }
    return (
      isLockActive(res.record, this.store.nowMs()) &&
      res.record.ownerId === lease.ownerId &&
      res.record.fencingToken === lease.fencingToken
    );
  }
}