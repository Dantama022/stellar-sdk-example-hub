/**
 * Safe, owner- and fencing-token-verified lock release with idempotent repeat
 * release handling and explicit expiry checks (ISSUE-479).
 */
import {
  appendHistoryEntry,
  isLockExpired,
  toUtcIso,
  validateLockRecord,
} from './lock-model';
import {
  LockLease,
  LockRecord,
  LockStore,
  ReleaseLockOptions,
  ReleaseLockResult,
} from './types';

export async function releaseWorkflowLock(
  store: LockStore,
  lease: LockLease,
  options: ReleaseLockOptions = {},
): Promise<ReleaseLockResult> {
  const readRes = await store.getLock(lease.workflowId);
  if (readRes.status === 'error') {
    return {
      released: false,
      alreadyReleased: false,
      reason: readRes.error.code,
      error: readRes.error,
      detail: readRes.error.message,
    };
  }

  const current = readRes.record;
  if (!current) {
    return {
      released: false,
      alreadyReleased: false,
      reason: 'lock_not_found',
      detail: `No lock record exists for workflow "${lease.workflowId}".`,
    };
  }

  const validation = validateLockRecord(current);
  if (!validation.valid) {
    return {
      released: false,
      alreadyReleased: false,
      reason: 'invalid_lock_record',
      record: current,
      detail: `Invalid lock record: ${validation.errors.join(' ')}`,
    };
  }

  if (current.ownerId !== lease.ownerId) {
    return {
      released: false,
      alreadyReleased: current.status === 'released',
      reason: 'not_owner',
      record: current,
      detail: `Worker "${lease.ownerId}" cannot release lock owned by "${current.ownerId}".`,
    };
  }

  if (current.fencingToken !== lease.fencingToken) {
    return {
      released: false,
      alreadyReleased: current.status === 'released',
      reason: 'stale_fencing_token',
      record: current,
      detail: `Release rejected: stale fencing token ${lease.fencingToken} vs current ${current.fencingToken}.`,
    };
  }

  // Repeated release by the same owner & token is safely idempotent.
  if (current.status === 'released') {
    return {
      released: true,
      alreadyReleased: true,
      record: current,
      detail: `Lock for "${lease.workflowId}" was already released at ${current.releasedAtUtc}.`,
    };
  }

  const nowMs = store.nowMs();
  if (isLockExpired(current, nowMs)) {
    if (current.status === 'active') {
      const expiredRecord: LockRecord = {
        ...current,
        status: 'expired',
        version: current.version + 1,
        releaseReason: 'expired_before_release',
        ownershipHistory: appendHistoryEntry(
          current,
          'expired_on_release',
          lease.ownerId,
          lease.fencingToken,
          nowMs,
          `Release arrived after expiration (${current.expiresAtUtc}).`,
        ),
      };
      const markRes = await store.compareAndSet(current.workflowId, current.version, expiredRecord);
      if (markRes.status === 'committed') {
        store.recordExpiration(current.workflowId);
        return {
          released: false,
          alreadyReleased: false,
          reason: 'lock_expired',
          record: markRes.record,
          detail: `Lock for "${lease.workflowId}" had already expired at ${current.expiresAtUtc}.`,
        };
      }
    }
    return {
      released: false,
      alreadyReleased: false,
      reason: 'lock_expired',
      record: current,
      detail: `Lock for "${lease.workflowId}" is expired and cannot be released cleanly.`,
    };
  }

  const reason = options.reason ?? 'completed';
  const updated: LockRecord = {
    ...current,
    status: 'released',
    version: current.version + 1,
    releasedAtMs: nowMs,
    releasedAtUtc: toUtcIso(nowMs),
    releaseReason: reason,
    ownershipHistory: appendHistoryEntry(
      current,
      'released',
      lease.ownerId,
      lease.fencingToken,
      nowMs,
      `Released by "${lease.ownerId}" (token=${lease.fencingToken}): ${reason}`,
    ),
  };

  const casRes = await store.compareAndSet(lease.workflowId, current.version, updated);
  if (casRes.status === 'error') {
    return {
      released: false,
      alreadyReleased: false,
      reason: casRes.error.code,
      error: casRes.error,
      detail: casRes.error.message,
    };
  }

  if (casRes.status === 'conflict') {
    return {
      released: false,
      alreadyReleased: false,
      reason: 'concurrent_modification',
      detail: `Concurrent modification prevented releasing "${lease.workflowId}".`,
    };
  }

  return {
    released: true,
    alreadyReleased: false,
    record: casRes.record,
    detail: `Released lock for "${lease.workflowId}" (token=${lease.fencingToken}).`,
  };
}