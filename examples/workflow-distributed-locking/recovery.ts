/**
 * Detects expired/abandoned workflow locks and performs atomic CAS recovery
 * issuing a new monotonically increasing fencing token while preserving the
 * entire prior ownership and release history (ISSUE-479).
 */
import {
  appendHistoryEntry,
  createLockRecord,
  isLockExpired,
  toLockLease,
  validateLockRecord,
} from './lock-model';
import {
  DEFAULT_ABANDON_THRESHOLD_MS,
  DEFAULT_LEASE_DURATION_MS,
  ExpiredLockReport,
  LockRecoveryOptions,
  LockRecoveryResult,
  LockStore,
} from './types';

export async function detectExpiredLocks(
  store: LockStore,
  abandonThresholdMs = DEFAULT_ABANDON_THRESHOLD_MS,
): Promise<ExpiredLockReport[]> {
  const nowMs = store.nowMs();
  const records = await store.listLocks();
  const reports: ExpiredLockReport[] = [];

  for (const record of records) {
    if (!isLockExpired(record, nowMs)) {
      continue;
    }
    const overdueMs = Math.max(0, nowMs - record.expiresAtMs);
    reports.push({
      workflowId: record.workflowId,
      previousOwnerId: record.ownerId,
      fencingToken: record.fencingToken,
      status: record.status === 'active' ? 'expired' : record.status,
      expiresAtUtc: record.expiresAtUtc,
      overdueMs,
      isAbandoned: record.status === 'abandoned' || overdueMs >= abandonThresholdMs,
    });
  }

  return reports;
}

export async function recoverAbandonedLock(
  store: LockStore,
  workflowId: string,
  newOwnerId: string,
  options: LockRecoveryOptions = {},
): Promise<LockRecoveryResult> {
  if (!workflowId?.trim() || !newOwnerId?.trim()) {
    return {
      recovered: false,
      reason: 'invalid_request',
      detail: 'workflowId and newOwnerId must be non-empty strings.',
    };
  }

  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  if (!Number.isFinite(leaseDurationMs) || leaseDurationMs <= 0) {
    return {
      recovered: false,
      reason: 'invalid_request',
      detail: 'leaseDurationMs must be a positive finite number.',
    };
  }

  const readRes = await store.getLock(workflowId);
  if (readRes.status === 'error') {
    return {
      recovered: false,
      reason: readRes.error.code,
      error: readRes.error,
      detail: readRes.error.message,
    };
  }

  const current = readRes.record;
  if (!current) {
    return {
      recovered: false,
      reason: 'lock_not_found',
      detail: `No lock record exists for workflow "${workflowId}".`,
    };
  }

  const validation = validateLockRecord(current);
  if (!validation.valid) {
    return {
      recovered: false,
      reason: 'invalid_lock_record',
      detail: `Invalid lock record: ${validation.errors.join(' ')}`,
    };
  }

  const nowMs = store.nowMs();
  if (!isLockExpired(current, nowMs)) {
    return {
      recovered: false,
      reason: 'lock_still_active',
      detail: `Lock for "${workflowId}" is still active under "${current.ownerId}" until ${current.expiresAtUtc}.`,
    };
  }

  const tokenRes = await store.nextFencingToken();
  if (tokenRes.status === 'error') {
    return {
      recovered: false,
      reason: tokenRes.error.code,
      error: tokenRes.error,
      detail: tokenRes.error.message,
    };
  }

  const abandonThresholdMs = options.abandonThresholdMs ?? DEFAULT_ABANDON_THRESHOLD_MS;
  const overdueMs = Math.max(0, nowMs - current.expiresAtMs);
  const eventAction =
    overdueMs >= abandonThresholdMs ? 'abandoned_detected' : 'expired';

  const priorHistory = appendHistoryEntry(
    current,
    eventAction,
    current.ownerId,
    current.fencingToken,
    nowMs,
    `Detected ${eventAction} lock held by "${current.ownerId}" (overdue by ${overdueMs}ms).`,
  );

  const nextRecord = createLockRecord({
    workflowId,
    ownerId: newOwnerId,
    version: current.version + 1,
    fencingToken: tokenRes.token,
    nowMs,
    leaseDurationMs,
    action: 'recovered',
    priorHistory,
    detail:
      options.reason ??
      `Recovered abandoned lock from "${current.ownerId}" (prevToken=${current.fencingToken}) for "${newOwnerId}" (newToken=${tokenRes.token}).`,
  });

  const casRes = await store.compareAndSet(workflowId, current.version, nextRecord);
  if (casRes.status === 'error') {
    return {
      recovered: false,
      reason: casRes.error.code,
      error: casRes.error,
      detail: casRes.error.message,
    };
  }
  if (casRes.status === 'conflict') {
    return {
      recovered: false,
      reason: 'concurrent_modification',
      detail: `Another worker recovered or modified "${workflowId}" concurrently.`,
    };
  }

  if (current.status === 'active') {
    store.recordExpiration(workflowId);
  }
  store.recordRecovery(workflowId);

  return {
    recovered: true,
    previousOwnerId: current.ownerId,
    previousFencingToken: current.fencingToken,
    lease: toLockLease(casRes.record),
    record: casRes.record,
  };
}