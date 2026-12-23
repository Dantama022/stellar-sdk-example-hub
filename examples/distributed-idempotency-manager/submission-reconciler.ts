/**
 * Reconciles uncertain or pending Stellar transaction submissions using an
 * existing transaction hash via a Horizon or Soroban RPC adapter before any
 * retry or manual intervention decision (ISSUE-480).
 *
 * Includes a deterministic MockStellarSubmissionReconciler for offline demos
 * and tests without requiring live network access.
 */
import { toUtcIso } from './idempotency-record';
import { DEFAULT_RETRY_POLICY } from './retry-manager';
import {
  IdempotencyRecord,
  IdempotencyStore,
  ReconciliationLookupResult,
  ReconciliationResult,
  RetryPolicy,
  RpcProtocol,
  StellarNetworkName,
  StellarSubmissionReconciler,
} from './types';

export class MockStellarSubmissionReconciler implements StellarSubmissionReconciler {
  readonly protocol: RpcProtocol;
  private readonly responses = new Map<string, ReconciliationLookupResult>();

  constructor(protocol: RpcProtocol = 'horizon') {
    this.protocol = protocol;
  }

  setLookupResponse(
    txHash: string,
    network: StellarNetworkName,
    response: ReconciliationLookupResult,
  ): void {
    this.responses.set(`${network}::${txHash}`, response);
  }

  async lookupTransaction(
    txHash: string,
    network: StellarNetworkName,
  ): Promise<ReconciliationLookupResult> {
    const configured = this.responses.get(`${network}::${txHash}`);
    if (configured) {
      return configured;
    }
    return {
      status: 'not_found',
      txHash,
      detail: `Mock ${this.protocol} lookup found no record for txHash on ${network}.`,
    };
  }
}

/**
 * Inspects the recorded transaction hash against the reconciler adapter and
 * updates idempotency state conservatively. Never generates or submits a new
 * transaction during reconciliation.
 */
export async function reconcileSubmissionOutcome(
  store: IdempotencyStore,
  reconciler: StellarSubmissionReconciler,
  idempotencyKey: string,
  actor: string,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): Promise<ReconciliationResult> {
  const readRes = await store.getRecord(idempotencyKey);
  if (readRes.status === 'error') {
    return {
      reconciled: false,
      record: null,
      status: 'outcome_unknown',
      submissionState: 'outcome_unknown',
      allowAutomaticResubmission: false,
      detail: readRes.error.message,
    };
  }

  const current = readRes.record;
  if (!current) {
    return {
      reconciled: false,
      record: null,
      status: 'not_found',
      submissionState: 'not_prepared',
      allowAutomaticResubmission: false,
      detail: `Idempotency record "${idempotencyKey}" not found.`,
    };
  }

  if (current.status === 'completed') {
    return {
      reconciled: true,
      record: current,
      status: 'completed',
      submissionState: current.submission.state,
      allowAutomaticResubmission: false,
      detail: 'Operation is already completed; no reconciliation required.',
    };
  }

  const txHash = current.submission.txHash;
  if (!txHash) {
    const nowMs = store.nowMs();
    const escalated: IdempotencyRecord = {
      ...current,
      status: 'manual_review_required',
      version: current.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      recoveryHistory: [
        ...current.recoveryHistory,
        {
          decisionId: `rec-${current.recoveryHistory.length + 1}`,
          timestampMs: nowMs,
          timestampUtc: toUtcIso(nowMs),
          actor,
          action: 'escalate_manual_review',
          fromStatus: current.status,
          toStatus: 'manual_review_required',
          reason: 'No txHash recorded for uncertain submission; manual verification required.',
        },
      ],
    };
    const writeRes = await store.compareAndSet(idempotencyKey, current.version, escalated);
    return {
      reconciled: false,
      record: writeRes.status === 'committed' ? writeRes.record : current,
      status: 'manual_review_required',
      submissionState: current.submission.state,
      allowAutomaticResubmission: false,
      detail: 'Missing txHash prevents automated reconciliation; escalated to manual review.',
    };
  }

  store.recordMetric('recoveryAttempts');
  const lookup = await reconciler.lookupTransaction(txHash, current.submission.network);
  const nowMs = store.nowMs();
  const nextReconCount = current.submission.reconciliationCount + 1;
  const fromStatus = current.status;

  let nextRecord: IdempotencyRecord;
  let detail: string;
  let reconciled = false;

  if (lookup.status === 'confirmed') {
    reconciled = true;
    detail = `Confirmed on ledger ${lookup.ledger} via ${reconciler.protocol} (${txHash}).`;
    nextRecord = {
      ...current,
      status: 'completed',
      version: current.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      processingOwnerId: null,
      processingLeaseExpiresAtMs: null,
      processingLeaseExpiresAtUtc: null,
      failureInfo: null,
      storedResult: {
        resultRef: `tx:${txHash}`,
        payload: lookup.resultPayload ?? {
          txHash,
          ledger: lookup.ledger,
          resultCode: lookup.resultCode ?? 'tx_success',
        },
        storedAtUtc: toUtcIso(nowMs),
      },
      attempts: current.attempts.map((a, idx) =>
        idx === current.attempts.length - 1
          ? {
              ...a,
              finishedAtMs: nowMs,
              finishedAtUtc: toUtcIso(nowMs),
              outcome: 'reconciled_confirmed',
              detail,
            }
          : a,
      ),
      submission: {
        ...current.submission,
        state: 'confirmed',
        ledger: lookup.ledger,
        resultCode: lookup.resultCode ?? 'tx_success',
        lastReconciledAtUtc: toUtcIso(nowMs),
        reconciliationCount: nextReconCount,
      },
      recoveryHistory: [
        ...current.recoveryHistory,
        {
          decisionId: `rec-${current.recoveryHistory.length + 1}`,
          timestampMs: nowMs,
          timestampUtc: toUtcIso(nowMs),
          actor,
          action: 'reconcile_confirmed',
          fromStatus,
          toStatus: 'completed',
          reason: detail,
        },
      ],
    };
  } else if (lookup.status === 'accepted_pending_confirmation') {
    reconciled = true;
    detail = `Transaction ${txHash} accepted and awaiting ledger finality: ${lookup.detail}`;
    nextRecord = {
      ...current,
      status: 'processing',
      version: current.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      submission: {
        ...current.submission,
        state: 'accepted_pending_confirmation',
        lastReconciledAtUtc: toUtcIso(nowMs),
        reconciliationCount: nextReconCount,
      },
      recoveryHistory: [
        ...current.recoveryHistory,
        {
          decisionId: `rec-${current.recoveryHistory.length + 1}`,
          timestampMs: nowMs,
          timestampUtc: toUtcIso(nowMs),
          actor,
          action: 'reconcile_pending_confirmation',
          fromStatus,
          toStatus: 'processing',
          reason: detail,
        },
      ],
    };
  } else if (lookup.status === 'rejected') {
    reconciled = true;
    detail = `Transaction ${txHash} confirmed rejected (${lookup.resultCode}): ${lookup.detail}`;
    nextRecord = {
      ...current,
      status: 'failed',
      version: current.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      processingOwnerId: null,
      processingLeaseExpiresAtMs: null,
      processingLeaseExpiresAtUtc: null,
      failureInfo: {
        code: lookup.resultCode,
        message: lookup.detail,
        retryable: lookup.retryable,
        occurredAtUtc: toUtcIso(nowMs),
      },
      attempts: current.attempts.map((a, idx) =>
        idx === current.attempts.length - 1
          ? {
              ...a,
              finishedAtMs: nowMs,
              finishedAtUtc: toUtcIso(nowMs),
              outcome: 'reconciled_rejected',
              detail,
            }
          : a,
      ),
      submission: {
        ...current.submission,
        state: 'rejected',
        resultCode: lookup.resultCode,
        lastReconciledAtUtc: toUtcIso(nowMs),
        reconciliationCount: nextReconCount,
      },
      recoveryHistory: [
        ...current.recoveryHistory,
        {
          decisionId: `rec-${current.recoveryHistory.length + 1}`,
          timestampMs: nowMs,
          timestampUtc: toUtcIso(nowMs),
          actor,
          action: 'reconcile_rejected',
          fromStatus,
          toStatus: 'failed',
          reason: detail,
        },
      ],
    };
  } else {
    // `not_found` or `lookup_error` NEVER proves failure; escalate after limit.
    const escalate =
      nextReconCount >= policy.escalateUnknownToManualReviewAfterReconciles;
    const nextStatus = escalate ? 'manual_review_required' : 'outcome_unknown';
    detail =
      `Reconciliation attempt #${nextReconCount} returned "${lookup.status}": ${lookup.detail}` +
      (escalate ? ' Escalated to manual review.' : ' Keeping outcome_unknown; do NOT resubmit.');
    nextRecord = {
      ...current,
      status: nextStatus,
      version: current.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      submission: {
        ...current.submission,
        state: 'outcome_unknown',
        lastReconciledAtUtc: toUtcIso(nowMs),
        reconciliationCount: nextReconCount,
      },
      recoveryHistory: [
        ...current.recoveryHistory,
        {
          decisionId: `rec-${current.recoveryHistory.length + 1}`,
          timestampMs: nowMs,
          timestampUtc: toUtcIso(nowMs),
          actor,
          action: escalate ? 'escalate_manual_review' : 'reconcile_unresolved',
          fromStatus,
          toStatus: nextStatus,
          reason: detail,
        },
      ],
    };
  }

  const writeRes = await store.compareAndSet(idempotencyKey, current.version, nextRecord);
  if (writeRes.status !== 'committed') {
    return {
      reconciled: false,
      record: null,
      status: current.status,
      submissionState: current.submission.state,
      allowAutomaticResubmission: false,
      detail:
        writeRes.status === 'error'
          ? writeRes.error.message
          : 'Concurrent update prevented persisting reconciliation result.',
    };
  }

  return {
    reconciled,
    record: writeRes.record,
    status: writeRes.record.status,
    submissionState: writeRes.record.submission.state,
    allowAutomaticResubmission: false,
    detail,
  };
}