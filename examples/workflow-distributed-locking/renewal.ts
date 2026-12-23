/**
 * Ownership- and fencing-token-verified lock renewal using the store's
 * authoritative clock and atomic CAS update (ISSUE-479).
 */
import {
  appendHistoryEntry,
  isLockExpired,
  toLockLease,
  toUtcIso,
  validateLockRecord,
} from './lock-model';
import {
  DEFAULT_LEASE_DURATION_MS,
  LockLease,
  LockRecord,
  LockStore,
  RenewLockOptions,
  RenewLockResult,
} from './types';

export async function renewWorkflowLock(
  store: LockStore,
  lease: LockLease,
  options: RenewLockOptions = {},
): Promise<RenewLockResult> {
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    return {
      renewed: false,
      reason: 'invalid_request',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: 'leaseDurationMs must be a positive finite number.',
    };
  }

  const readRes = await store.getLock(lease.workflowId);
  if (readRes.status === 'error') {
    return {
      renewed: false,
      reason: readRes.error.code,
      error: readRes.error,
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: readRes.error.message,
    };
  }

  const current = readRes.record;
  if (!current) {
    return {
      renewed: false,
      reason: 'lock_not_found',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `No lock record exists for workflow "${lease.workflowId}".`,
    };
  }

  const validation = validateLockRecord(current);
  if (!validation.valid) {
    return {
      renewed: false,
      reason: 'invalid_lock_record',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `Invalid lock record: ${validation.errors.join(' ')}`,
    };
  }

  if (current.ownerId !== lease.ownerId) {
    return {
      renewed: false,
      reason: 'not_owner',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `Worker "${lease.ownerId}" does not own lock for "${lease.workflowId}" (current owner: "${current.ownerId}").`,
    };
  }

  if (current.fencingToken !== lease.fencingToken) {
    return {
      renewed: false,
      reason: 'stale_fencing_token',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `Stale fencing token ${lease.fencingToken}; current lock token is ${current.fencingToken}.`,
    };
  }

  if (current.status === 'released') {
    return {
      renewed: false,
      reason: 'lock_released',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `Lock for "${lease.workflowId}" has already been released.`,
    };
  }

  const nowMs = store.nowMs();
  if (isLockExpired(current, nowMs)) {
    if (current.status === 'active') {
      const expiredRecord: LockRecord = {
        ...current,
        status: 'expired',
        version: current.version + 1,
        ownershipHistory: appendHistoryEntry(
          current,
          'expired',
          current.ownerId,
          current.fencingToken,
          nowMs,
          `Renewal rejected after lease expiry (${current.expiresAtUtc}).`,
        ),
      };
      const markRes = await store.compareAndSet(current.workflowId, current.version, expiredRecord);
      if (markRes.status === 'committed') {
        store.recordExpiration(current.workflowId);
      }
    }
    return {
      renewed: false,
      reason: 'lock_expired',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `Lock for "${lease.workflowId}" expired at ${current.expiresAtUtc}; renewal rejected.`,
    };
  }

  const nextExpiresAtMs = nowMs + leaseDurationMs;
  const updated: LockRecord = {
    ...current,
    version: current.version + 1,
    expiresAtMs: nextExpiresAtMs,
    expiresAtUtc: toUtcIso(nextExpiresAtMs),
    renewalCount: current.renewalCount + 1,
    lastRenewedAtMs: nowMs,
    lastRenewedAtUtc: toUtcIso(nowMs),
    ownershipHistory: appendHistoryEntry(
      current,
      'renewed',
      lease.ownerId,
      lease.fencingToken,
      nowMs,
      `Renewed lease #${current.renewalCount + 1} until ${toUtcIso(nextExpiresAtMs)}.`,
    ),
  };

  const casRes = await store.compareAndSet(lease.workflowId, current.version, updated);
  if (casRes.status === 'error') {
    return {
      renewed: false,
      reason: casRes.error.code,
      error: casRes.error,
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: casRes.error.message,
    };
  }

  if (casRes.status === 'conflict') {
    return {
      renewed: false,
      reason: 'concurrent_modification',
      mustHaltProtectedWork: true,
      allowAutomaticResubmission: false,
      detail: `Concurrent renewal or ownership change prevented renewing "${lease.workflowId}".`,
    };
  }

  return {
    renewed: true,
    lease: toLockLease(casRes.record),
    record: casRes.record,
  };
}