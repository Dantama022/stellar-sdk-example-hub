/**
 * Exclusive atomic lock acquisition with configurable lease duration,
 * acquisition timeout, conflict tracking, and conservative handling of
 * storage unavailability or uncertain responses (ISSUE-479).
 */
import {
  appendHistoryEntry,
  createLockRecord,
  isLockActive,
  toLockLease,
  validateLockRecord,
} from './lock-model';
import {
  AcquireLockOptions,
  AcquireLockResult,
  DEFAULT_ACQUIRE_TIMEOUT_MS,
  DEFAULT_LEASE_DURATION_MS,
  DEFAULT_RETRY_INTERVAL_MS,
  LockStore,
  SleepFn,
} from './types';

const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function acquireWorkflowLock(
  store: LockStore,
  workflowId: string,
  ownerId: string,
  options: AcquireLockOptions = {},
  sleep: SleepFn = defaultSleep,
): Promise<AcquireLockResult> {
  if (!workflowId?.trim() || !ownerId?.trim()) {
    return {
      acquired: false,
      reason: 'invalid_request',
      attempts: 0,
      conflicts: 0,
      currentOwnerId: null,
      currentExpiresAtUtc: null,
      allowAutomaticResubmission: false,
      detail: 'workflowId and ownerId must be non-empty strings.',
    };
  }

  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const acquireTimeoutMs = options.acquireTimeoutMs ?? DEFAULT_ACQUIRE_TIMEOUT_MS;
  const retryIntervalMs = options.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS;

  if (
    !Number.isFinite(leaseDurationMs) ||
    leaseDurationMs <= 0 ||
    !Number.isFinite(acquireTimeoutMs) ||
    acquireTimeoutMs < 0 ||
    !Number.isFinite(retryIntervalMs) ||
    retryIntervalMs < 0
  ) {
    return {
      acquired: false,
      reason: 'invalid_request',
      attempts: 0,
      conflicts: 0,
      currentOwnerId: null,
      currentExpiresAtUtc: null,
      allowAutomaticResubmission: false,
      detail: 'leaseDurationMs must be > 0; acquireTimeoutMs and retryIntervalMs must be >= 0.',
    };
  }

  const startMs = store.nowMs();
  const deadlineMs = startMs + acquireTimeoutMs;
  let attempts = 0;
  let conflicts = 0;
  let lastOwnerId: string | null = null;
  let lastExpiresAtUtc: string | null = null;

  while (true) {
    attempts += 1;
    const nowMs = store.nowMs();

    const readRes = await store.getLock(workflowId);
    if (readRes.status === 'error') {
      return {
        acquired: false,
        reason: readRes.error.code,
        attempts,
        conflicts,
        currentOwnerId: lastOwnerId,
        currentExpiresAtUtc: lastExpiresAtUtc,
        error: readRes.error,
        allowAutomaticResubmission: false,
        detail: readRes.error.message,
      };
    }

    const existing = readRes.record;
    if (existing) {
      const validation = validateLockRecord(existing);
      if (!validation.valid) {
        return {
          acquired: false,
          reason: 'invalid_lock_record',
          attempts,
          conflicts,
          currentOwnerId: existing.ownerId,
          currentExpiresAtUtc: existing.expiresAtUtc,
          allowAutomaticResubmission: false,
          detail: `Existing lock record failed validation: ${validation.errors.join(' ')}`,
        };
      }

      if (isLockActive(existing, nowMs)) {
        conflicts += 1;
        store.recordConflict(workflowId);
        lastOwnerId = existing.ownerId;
        lastExpiresAtUtc = existing.expiresAtUtc;

        const remainingMs = deadlineMs - store.nowMs();
        if (acquireTimeoutMs <= 0 || remainingMs <= 0) {
          return {
            acquired: false,
            reason: acquireTimeoutMs > 0 ? 'timeout' : 'lock_held',
            attempts,
            conflicts,
            currentOwnerId: existing.ownerId,
            currentExpiresAtUtc: existing.expiresAtUtc,
            allowAutomaticResubmission: false,
            detail: `Lock for "${workflowId}" is actively held by "${existing.ownerId}" until ${existing.expiresAtUtc}.`,
          };
        }

        await sleep(Math.min(retryIntervalMs, remainingMs));
        continue;
      }
    }

    // Allocate strictly monotonically increasing fencing token before CAS write.
    const tokenRes = await store.nextFencingToken();
    if (tokenRes.status === 'error') {
      return {
        acquired: false,
        reason: tokenRes.error.code,
        attempts,
        conflicts,
        currentOwnerId: existing?.ownerId ?? null,
        currentExpiresAtUtc: existing?.expiresAtUtc ?? null,
        error: tokenRes.error,
        allowAutomaticResubmission: false,
        detail: tokenRes.error.message,
      };
    }

    const wasExpiredOrAbandoned =
      existing !== null &&
      (existing.status === 'expired' ||
        existing.status === 'abandoned' ||
        (existing.status === 'active' && nowMs >= existing.expiresAtMs));

    const priorHistory = existing
      ? wasExpiredOrAbandoned && existing.status === 'active'
        ? appendHistoryEntry(
            existing,
            'expired',
            existing.ownerId,
            existing.fencingToken,
            nowMs,
            `Lease expired before acquisition by "${ownerId}".`,
          )
        : existing.ownershipHistory
      : [];

    const nextRecord = createLockRecord({
      workflowId,
      ownerId,
      version: existing ? existing.version + 1 : 1,
      fencingToken: tokenRes.token,
      nowMs,
      leaseDurationMs,
      action: wasExpiredOrAbandoned ? 'recovered' : 'acquired',
      priorHistory,
      detail:
        options.reason ??
        (wasExpiredOrAbandoned
          ? `Recovered expired lock from "${existing!.ownerId}" (prevToken=${existing!.fencingToken}) for "${ownerId}" (newToken=${tokenRes.token}).`
          : `Acquired exclusive lock for "${ownerId}" (token=${tokenRes.token}).`),
    });

    const casRes = await store.compareAndSet(
      workflowId,
      existing ? existing.version : null,
      nextRecord,
    );

    if (casRes.status === 'committed') {
      if (wasExpiredOrAbandoned) {
        if (existing?.status === 'active') {
          store.recordExpiration(workflowId);
        }
        store.recordRecovery(workflowId);
      }
      return {
        acquired: true,
        lease: toLockLease(casRes.record),
        record: casRes.record,
        attempts,
        conflicts,
      };
    }

    if (casRes.status === 'error') {
      // Never assume ownership on uncertain or failed CAS storage response.
      return {
        acquired: false,
        reason: casRes.error.code,
        attempts,
        conflicts,
        currentOwnerId: lastOwnerId,
        currentExpiresAtUtc: lastExpiresAtUtc,
        error: casRes.error,
        allowAutomaticResubmission: false,
        detail: casRes.error.message,
      };
    }

    // CAS conflict from competing worker race.
    conflicts += 1;
    store.recordConflict(workflowId);
    lastOwnerId = casRes.current?.ownerId ?? null;
    lastExpiresAtUtc = casRes.current?.expiresAtUtc ?? null;

    const remainingMs = deadlineMs - store.nowMs();
    if (acquireTimeoutMs <= 0 || remainingMs <= 0) {
      return {
        acquired: false,
        reason: acquireTimeoutMs > 0 ? 'timeout' : 'lock_held',
        attempts,
        conflicts,
        currentOwnerId: lastOwnerId,
        currentExpiresAtUtc: lastExpiresAtUtc,
        allowAutomaticResubmission: false,
        detail: `CAS conflict acquiring "${workflowId}"; competing worker committed version ${casRes.current?.version ?? 'unknown'}.`,
      };
    }

    await sleep(Math.min(retryIntervalMs, remainingMs));
  }
}