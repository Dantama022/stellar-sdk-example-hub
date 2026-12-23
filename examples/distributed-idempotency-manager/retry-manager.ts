/**
 * Retry eligibility evaluation, exponential backoff calculation, and safe
 * abandoned-processing recovery for idempotency records (ISSUE-480).
 */
import { toUtcIso } from './idempotency-record';
import {
  IdempotencyRecord,
  IdempotencyStore,
  RetryEligibilityResult,
  RetryPolicy,
} from './types';

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  retryableFailureCodes: [
    'temporary_dependency_error',
    'rate_limited',
    'tx_bad_seq_retryable',
    'ledger_busy',
  ],
  baseBackoffMs: 1_000,
  maxBackoffMs: 30_000,
  abandonedProcessingGraceMs: 5_000,
  escalateUnknownToManualReviewAfterReconciles: 3,
};

export function computeRetryBackoffMs(
  attemptCount: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): number {
  const exponent = Math.max(0, attemptCount - 1);
  return Math.min(policy.maxBackoffMs, policy.baseBackoffMs * Math.pow(2, exponent));
}

export function evaluateRetryEligibility(
  record: IdempotencyRecord,
  nowMs: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): RetryEligibilityResult {
  if (record.status === 'completed') {
    return {
      eligible: false,
      requiresReconciliation: false,
      requiresManualReview: false,
      nextBackoffMs: null,
      reason: 'Operation is already completed; retries are strictly prohibited.',
    };
  }

  if (record.status === 'manual_review_required') {
    return {
      eligible: false,
      requiresReconciliation: false,
      requiresManualReview: true,
      nextBackoffMs: null,
      reason: 'Operation requires explicit manual review before any further action.',
    };
  }

  if (record.status === 'outcome_unknown') {
    return {
      eligible: false,
      requiresReconciliation: true,
      requiresManualReview:
        record.submission.reconciliationCount >=
        policy.escalateUnknownToManualReviewAfterReconciles,
      nextBackoffMs: null,
      reason: 'Outcome is unknown; transaction status reconciliation is mandatory before retry.',
    };
  }

  if (
    record.submission.state === 'prepared' ||
    record.submission.state === 'accepted_pending_confirmation' ||
    record.submission.state === 'outcome_unknown'
  ) {
    return {
      eligible: false,
      requiresReconciliation: true,
      requiresManualReview: false,
      nextBackoffMs: null,
      reason: `Existing submission state "${record.submission.state}" must be reconciled before any resubmission.`,
    };
  }

  if (record.status === 'processing') {
    const expiresAt = record.processingLeaseExpiresAtMs ?? nowMs + 1;
    const isAbandoned = nowMs >= expiresAt + policy.abandonedProcessingGraceMs;
    return {
      eligible: false,
      requiresReconciliation: false,
      requiresManualReview: false,
      nextBackoffMs: null,
      reason: isAbandoned
        ? 'Processing lease is abandoned; execute safe recovery before reclaiming.'
        : `Operation is actively processing under "${record.processingOwnerId ?? 'unknown'}".`,
    };
  }

  if (record.status === 'pending') {
    return {
      eligible: true,
      requiresReconciliation: false,
      requiresManualReview: false,
      nextBackoffMs: 0,
      reason: 'Operation is pending and eligible to be claimed.',
    };
  }

  // status === 'failed'
  if (!record.failureInfo?.retryable) {
    return {
      eligible: false,
      requiresReconciliation: false,
      requiresManualReview: false,
      nextBackoffMs: null,
      reason: `Previous failure "${record.failureInfo?.code ?? 'unknown'}" is marked permanent/non-retryable.`,
    };
  }

  if (record.attemptCount >= policy.maxAttempts) {
    return {
      eligible: false,
      requiresReconciliation: false,
      requiresManualReview: true,
      nextBackoffMs: null,
      reason: `Retry limit exhausted (${record.attemptCount}/${policy.maxAttempts}).`,
    };
  }

  return {
    eligible: true,
    requiresReconciliation: false,
    requiresManualReview: false,
    nextBackoffMs: computeRetryBackoffMs(record.attemptCount, policy),
    reason: `Retryable failure "${record.failureInfo.code}" within limit (${record.attemptCount}/${policy.maxAttempts}).`,
  };
}

export interface RecoverAbandonedResult {
  recovered: boolean;
  record: IdempotencyRecord | null;
  detail: string;
}

/**
 * Safely recovers an abandoned `processing` record:
 * - If a transaction was prepared/accepted/uncertain, transitions to
 *   `outcome_unknown` (never back to blind `pending` resubmission).
 * - If no transaction was prepared, moves back to `pending` (if retries remain)
 *   or escalates to `manual_review_required`.
 */
export async function recoverAbandonedProcessingRecord(
  store: IdempotencyStore,
  idempotencyKey: string,
  actor: string,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): Promise<RecoverAbandonedResult> {
  const readRes = await store.getRecord(idempotencyKey);
  if (readRes.status === 'error') {
    return { recovered: false, record: null, detail: readRes.error.message };
  }
  const current = readRes.record;
  if (!current) {
    return {
      recovered: false,
      record: null,
      detail: `No record found for idempotency key "${idempotencyKey}".`,
    };
  }
  if (current.status !== 'processing') {
    return {
      recovered: false,
      record: current,
      detail: `Record is in status "${current.status}", not "processing".`,
    };
  }

  const nowMs = store.nowMs();
  const leaseEnd = current.processingLeaseExpiresAtMs ?? 0;
  if (nowMs < leaseEnd + policy.abandonedProcessingGraceMs) {
    return {
      recovered: false,
      record: current,
      detail: `Processing lease has not exceeded grace period (${policy.abandonedProcessingGraceMs}ms).`,
    };
  }

  store.recordMetric('recoveryAttempts');

  const hasPotentialTx =
    current.submission.state === 'prepared' ||
    current.submission.state === 'accepted_pending_confirmation' ||
    current.submission.state === 'outcome_unknown' ||
    current.submission.txHash !== null;

  const targetStatus = hasPotentialTx
    ? 'outcome_unknown'
    : current.attemptCount < policy.maxAttempts
      ? 'pending'
      : 'manual_review_required';

  const action = hasPotentialTx
    ? 'reclaim_abandoned_to_unknown'
    : targetStatus === 'pending'
      ? 'reclaim_abandoned_to_pending'
      : 'escalate_manual_review';

  const reason = hasPotentialTx
    ? `Abandoned processing had submission state "${current.submission.state}" (txHash=${current.submission.txHash ?? 'none'}); requires reconciliation.`
    : targetStatus === 'pending'
      ? `Abandoned processing had no prepared tx and attempts ${current.attemptCount}/${policy.maxAttempts}; returned to pending.`
      : `Abandoned processing exhausted retry limit (${current.attemptCount}/${policy.maxAttempts}); escalated to manual review.`;

  const updatedAttempts = current.attempts.map((a) =>
    a.outcome === 'in_progress'
      ? {
          ...a,
          finishedAtMs: nowMs,
          finishedAtUtc: toUtcIso(nowMs),
          outcome: 'abandoned' as const,
          detail: `Abandoned by "${current.processingOwnerId ?? 'unknown'}"; recovered by "${actor}".`,
        }
      : a,
  );

  const nextRecord: IdempotencyRecord = {
    ...current,
    status: targetStatus,
    version: current.version + 1,
    updatedAtMs: nowMs,
    updatedAtUtc: toUtcIso(nowMs),
    attempts: updatedAttempts,
    processingOwnerId: null,
    processingLeaseExpiresAtMs: null,
    processingLeaseExpiresAtUtc: null,
    fencingToken: null,
    submission: hasPotentialTx
      ? {
          ...current.submission,
          state:
            current.submission.state === 'accepted_pending_confirmation'
              ? 'accepted_pending_confirmation'
              : 'outcome_unknown',
        }
      : current.submission,
    recoveryHistory: [
      ...current.recoveryHistory,
      {
        decisionId: `rec-${current.recoveryHistory.length + 1}`,
        timestampMs: nowMs,
        timestampUtc: toUtcIso(nowMs),
        actor,
        action,
        fromStatus: 'processing',
        toStatus: targetStatus,
        reason,
      },
    ],
  };

  const writeRes = await store.compareAndSet(idempotencyKey, current.version, nextRecord);
  if (writeRes.status !== 'committed') {
    return {
      recovered: false,
      record: null,
      detail:
        writeRes.status === 'error'
          ? writeRes.error.message
          : 'Concurrent modification prevented abandoned-record recovery.',
    };
  }

  return { recovered: true, record: writeRes.record, detail: reason };
}