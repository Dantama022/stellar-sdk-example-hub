/**
 * Coordinates atomic idempotency claiming, optional ISSUE-479 distributed
 * workflow locking, execution attempt recording, and distinct Stellar
 * transaction prepare -> submit safety (ISSUE-480).
 *
 * Crucial guarantee: an ambiguous submission response or post-execution
 * persistence failure ALWAYS transitions to `outcome_unknown` and NEVER
 * automatically triggers another submission.
 */
import type { LockLease, WorkflowLockManager } from '../workflow-distributed-locking';
import {
  generateIdempotencyKey,
  validateIdempotencyKey,
} from './idempotency-key';
import {
  createPendingIdempotencyRecord,
  toUtcIso,
} from './idempotency-record';
import {
  computeRequestFingerprint,
  redactSensitiveText,
} from './request-fingerprint';
import {
  buildCompletedOutcome,
  buildFailureOutcome,
  buildInProgressOutcome,
  buildInvalidRequestOutcome,
  buildKeyConflictOutcome,
  buildManualReviewOutcome,
  buildOutcomeUnknown,
  buildStorageErrorOutcome,
} from './result-handler';
import {
  DEFAULT_RETRY_POLICY,
  evaluateRetryEligibility,
} from './retry-manager';
import {
  DEFAULT_PROCESSING_LEASE_MS,
  IdempotencyExecutionOutcome,
  IdempotencyRecord,
  IdempotencyRequest,
  IdempotencyStore,
  PreparedTransaction,
  RetryPolicy,
  SubmissionResponse,
} from './types';

export class ClassifiedOperationError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, retryable: boolean) {
    super(message);
    this.name = 'ClassifiedOperationError';
    this.code = code;
    this.retryable = retryable;
  }
}

export interface TransactionWorkflowHooks<T> {
  /** Prepares and signs externally without submitting. Returns stable txHash. */
  prepare: () => Promise<PreparedTransaction>;
  /** Submits an already-prepared transaction. Never call twice for same txHash on timeout. */
  submit: (prepared: PreparedTransaction) => Promise<SubmissionResponse>;
  /** Optional mapper from confirmed submission response to stored result payload. */
  mapConfirmedResult?: (response: Extract<SubmissionResponse, { outcome: 'confirmed' }>) => T;
}

export interface CoordinatorOptions {
  retryPolicy?: RetryPolicy;
  /** Optional ISSUE-479 lock manager for worker exclusion (never replaces tx reconciliation). */
  lockManager?: WorkflowLockManager;
}

interface ClaimResult {
  claimed: boolean;
  record?: IdempotencyRecord;
  earlyOutcome?: IdempotencyExecutionOutcome<never>;
}

export class IdempotentExecutionCoordinator {
  private readonly store: IdempotencyStore;
  private readonly retryPolicy: RetryPolicy;
  private readonly lockManager?: WorkflowLockManager;

  constructor(store: IdempotencyStore, options: CoordinatorOptions = {}) {
    this.store = store;
    this.retryPolicy = options.retryPolicy ?? DEFAULT_RETRY_POLICY;
    this.lockManager = options.lockManager;
  }

  /**
   * Executes a general idempotent workflow or event operation with atomic
   * record creation, fingerprint enforcement, and safe result reuse.
   */
  async executeOperation<T>(
    request: IdempotencyRequest,
    handler: () => Promise<T>,
  ): Promise<IdempotencyExecutionOutcome<T>> {
    const resolved = this.resolveAndValidate(request);
    if ('earlyOutcome' in resolved) {
      return resolved.earlyOutcome;
    }

    const lease = await this.acquireOptionalLock(request);
    if (lease === 'conflict') {
      this.store.recordMetric('duplicateRequestsDetected');
      this.store.recordMetric('processingConflicts');
      return buildStorageErrorOutcome(
        resolved.idempotencyKey,
        'workflow_lock_held',
        `Workflow lock for "${request.workflowId}" is held by another worker.`,
        false,
      );
    }

    try {
      const claim = await this.claimRecordAtomically(
        resolved.idempotencyKey,
        resolved.fingerprint,
        resolved.includedFields,
        request,
        lease?.fencingToken ?? null,
      );
      if (!claim.claimed || !claim.record) {
        return claim.earlyOutcome!;
      }

      const activeRecord = claim.record;
      try {
        const result = await handler();
        const nowMs = this.store.nowMs();
        const completedRecord: IdempotencyRecord = {
          ...activeRecord,
          status: 'completed',
          version: activeRecord.version + 1,
          updatedAtMs: nowMs,
          updatedAtUtc: toUtcIso(nowMs),
          processingOwnerId: null,
          processingLeaseExpiresAtMs: null,
          processingLeaseExpiresAtUtc: null,
          failureInfo: null,
          storedResult: {
            resultRef: `res:${activeRecord.idempotencyKey}:v${activeRecord.version + 1}`,
            payload: result,
            storedAtUtc: toUtcIso(nowMs),
          },
          attempts: activeRecord.attempts.map((a, idx) =>
            idx === activeRecord.attempts.length - 1
              ? {
                  ...a,
                  finishedAtMs: nowMs,
                  finishedAtUtc: toUtcIso(nowMs),
                  outcome: 'completed',
                  detail: 'Operation completed successfully.',
                }
              : a,
          ),
        };

        const writeRes = await this.store.compareAndSet(
          activeRecord.idempotencyKey,
          activeRecord.version,
          completedRecord,
        );
        if (writeRes.status !== 'committed') {
          return buildOutcomeUnknown(
            activeRecord.idempotencyKey,
            activeRecord.attemptCount,
            activeRecord.submission.state,
            activeRecord.submission.txHash,
            'Operation executed, but persisting completion failed or was uncertain; do NOT auto-retry.',
          );
        }

        return buildCompletedOutcome<T>(writeRes.record, false);
      } catch (error) {
        return this.persistOperationFailure(activeRecord, error);
      }
    } finally {
      if (lease && this.lockManager) {
        await this.lockManager.release(lease, { reason: 'idempotency_coordinator_done' });
      }
    }
  }

  /**
   * Executes a transaction-submission workflow separating preparation from
   * submission and persisting `txHash` BEFORE calling `submit()`.
   */
  async executeTransactionWorkflow<T = unknown>(
    request: IdempotencyRequest,
    hooks: TransactionWorkflowHooks<T>,
  ): Promise<IdempotencyExecutionOutcome<T>> {
    const resolved = this.resolveAndValidate(request);
    if ('earlyOutcome' in resolved) {
      return resolved.earlyOutcome;
    }

    const lease = await this.acquireOptionalLock(request);
    if (lease === 'conflict') {
      this.store.recordMetric('duplicateRequestsDetected');
      this.store.recordMetric('processingConflicts');
      return buildStorageErrorOutcome(
        resolved.idempotencyKey,
        'workflow_lock_held',
        `Workflow lock for "${request.workflowId}" is held by another worker.`,
        false,
      );
    }

    try {
      const claim = await this.claimRecordAtomically(
        resolved.idempotencyKey,
        resolved.fingerprint,
        resolved.includedFields,
        request,
        lease?.fencingToken ?? null,
      );
      if (!claim.claimed || !claim.record) {
        return claim.earlyOutcome!;
      }

      let active = claim.record;

      // Step 1: Prepare transaction and persist txHash BEFORE submission.
      let prepared: PreparedTransaction;
      try {
        prepared = await hooks.prepare();
      } catch (prepErr) {
        return this.persistOperationFailure(active, prepErr);
      }

      const prepMs = this.store.nowMs();
      const afterPrepare: IdempotencyRecord = {
        ...active,
        version: active.version + 1,
        updatedAtMs: prepMs,
        updatedAtUtc: toUtcIso(prepMs),
        submission: {
          ...active.submission,
          state: 'prepared',
          protocol: prepared.protocol,
          network: prepared.network,
          txHash: prepared.txHash,
          preparedAtUtc: toUtcIso(prepMs),
        },
      };

      const prepPersist = await this.store.compareAndSet(
        active.idempotencyKey,
        active.version,
        afterPrepare,
      );
      if (prepPersist.status !== 'committed') {
        return buildStorageErrorOutcome(
          active.idempotencyKey,
          prepPersist.status === 'error' ? prepPersist.error.code : 'cas_conflict',
          'Failed to persist prepared txHash before submission; aborted safely without submitting.',
          prepPersist.status === 'error' && prepPersist.error.outcomeUncertain,
        );
      }
      active = prepPersist.record;

      // Step 2: Submit once. Any thrown error or ambiguous response -> outcome_unknown.
      let response: SubmissionResponse;
      try {
        response = await hooks.submit(prepared);
      } catch (submitErr) {
        const msg =
          submitErr instanceof Error ? submitErr.message : String(submitErr);
        return this.persistUnknownSubmission(
          active,
          prepared.txHash,
          `Submission threw an ambiguous error (${redactSensitiveText(msg)}); reconcile txHash before retrying.`,
        );
      }

      const nowMs = this.store.nowMs();
      if (response.outcome === 'timeout_or_ambiguous') {
        return this.persistUnknownSubmission(
          active,
          response.txHash,
          response.detail,
        );
      }

      if (response.outcome === 'accepted_pending_confirmation') {
        const pendingConfirmRecord: IdempotencyRecord = {
          ...active,
          status: 'processing',
          version: active.version + 1,
          updatedAtMs: nowMs,
          updatedAtUtc: toUtcIso(nowMs),
          submission: {
            ...active.submission,
            state: 'accepted_pending_confirmation',
            txHash: response.txHash,
            lastSubmittedAtUtc: toUtcIso(nowMs),
            submissionAttempts: [
              ...active.submission.submissionAttempts,
              {
                attemptNumber: active.attemptCount,
                attemptedAtUtc: toUtcIso(nowMs),
                txHash: response.txHash,
                protocol: prepared.protocol,
                responseState: 'accepted_pending_confirmation',
                detail: redactSensitiveText(response.detail),
              },
            ],
          },
        };
        const writeRes = await this.store.compareAndSet(
          active.idempotencyKey,
          active.version,
          pendingConfirmRecord,
        );
        if (writeRes.status !== 'committed') {
          return buildOutcomeUnknown(
            active.idempotencyKey,
            active.attemptCount,
            'outcome_unknown',
            response.txHash,
            'Transaction accepted, but persisting pending-confirmation state failed; reconcile txHash.',
          );
        }
        return buildInProgressOutcome(writeRes.record, response.detail);
      }

      if (response.outcome === 'rejected') {
        const rejectedRecord: IdempotencyRecord = {
          ...active,
          status: 'failed',
          version: active.version + 1,
          updatedAtMs: nowMs,
          updatedAtUtc: toUtcIso(nowMs),
          processingOwnerId: null,
          processingLeaseExpiresAtMs: null,
          processingLeaseExpiresAtUtc: null,
          failureInfo: {
            code: response.resultCode,
            message: redactSensitiveText(response.detail),
            retryable: response.retryable,
            occurredAtUtc: toUtcIso(nowMs),
          },
          attempts: active.attempts.map((a, idx) =>
            idx === active.attempts.length - 1
              ? {
                  ...a,
                  finishedAtMs: nowMs,
                  finishedAtUtc: toUtcIso(nowMs),
                  outcome: response.retryable ? 'failed_retryable' : 'failed_permanent',
                  detail: `Rejected (${response.resultCode}): ${redactSensitiveText(response.detail)}`,
                }
              : a,
          ),
          submission: {
            ...active.submission,
            state: 'rejected',
            txHash: response.txHash,
            resultCode: response.resultCode,
            lastSubmittedAtUtc: toUtcIso(nowMs),
            submissionAttempts: [
              ...active.submission.submissionAttempts,
              {
                attemptNumber: active.attemptCount,
                attemptedAtUtc: toUtcIso(nowMs),
                txHash: response.txHash,
                protocol: prepared.protocol,
                responseState: 'rejected',
                detail: redactSensitiveText(response.detail),
              },
            ],
          },
        };
        const writeRes = await this.store.compareAndSet(
          active.idempotencyKey,
          active.version,
          rejectedRecord,
        );
        if (writeRes.status !== 'committed') {
          return buildOutcomeUnknown(
            active.idempotencyKey,
            active.attemptCount,
            'outcome_unknown',
            response.txHash,
            'Transaction rejected, but persisting rejection failed; reconcile txHash before retrying.',
          );
        }
        return buildFailureOutcome(
          writeRes.record,
          response.retryable,
          response.resultCode,
          response.detail,
        );
      }

      // outcome === 'confirmed'
      const mappedResult = hooks.mapConfirmedResult
        ? hooks.mapConfirmedResult(response)
        : (response.resultPayload ?? {
            txHash: response.txHash,
            ledger: response.ledger,
            resultCode: response.resultCode ?? 'tx_success',
          });

      const confirmedRecord: IdempotencyRecord = {
        ...active,
        status: 'completed',
        version: active.version + 1,
        updatedAtMs: nowMs,
        updatedAtUtc: toUtcIso(nowMs),
        processingOwnerId: null,
        processingLeaseExpiresAtMs: null,
        processingLeaseExpiresAtUtc: null,
        failureInfo: null,
        storedResult: {
          resultRef: `tx:${response.txHash}`,
          payload: mappedResult,
          storedAtUtc: toUtcIso(nowMs),
        },
        attempts: active.attempts.map((a, idx) =>
          idx === active.attempts.length - 1
            ? {
                ...a,
                finishedAtMs: nowMs,
                finishedAtUtc: toUtcIso(nowMs),
                outcome: 'completed',
                detail: `Confirmed on ledger ${response.ledger} (${response.txHash}).`,
              }
            : a,
        ),
        submission: {
          ...active.submission,
          state: 'confirmed',
          txHash: response.txHash,
          ledger: response.ledger,
          resultCode: response.resultCode ?? 'tx_success',
          lastSubmittedAtUtc: toUtcIso(nowMs),
          submissionAttempts: [
            ...active.submission.submissionAttempts,
            {
              attemptNumber: active.attemptCount,
              attemptedAtUtc: toUtcIso(nowMs),
              txHash: response.txHash,
              protocol: prepared.protocol,
              responseState: 'confirmed',
              detail: `Confirmed on ledger ${response.ledger}.`,
            },
          ],
        },
      };

      const writeRes = await this.store.compareAndSet(
        active.idempotencyKey,
        active.version,
        confirmedRecord,
      );
      if (writeRes.status !== 'committed') {
        return buildOutcomeUnknown(
          active.idempotencyKey,
          active.attemptCount,
          'outcome_unknown',
          response.txHash,
          'Transaction confirmed, but persisting completion failed; reconcile txHash before any retry.',
        );
      }

      return buildCompletedOutcome<T>(writeRes.record, false);
    } finally {
      if (lease && this.lockManager) {
        await this.lockManager.release(lease, { reason: 'tx_workflow_done' });
      }
    }
  }

  private resolveAndValidate(
    request: IdempotencyRequest,
  ):
    | { idempotencyKey: string; fingerprint: string; includedFields: string[] }
    | { earlyOutcome: IdempotencyExecutionOutcome<never> } {
    if (!request.workflowId?.trim() || !request.operationId?.trim() || !request.workerId?.trim()) {
      return {
        earlyOutcome: buildInvalidRequestOutcome(
          request.idempotencyKey ?? 'invalid',
          'workflowId, operationId, and workerId must be non-empty strings.',
        ),
      };
    }

    let key: string;
    try {
      key =
        request.idempotencyKey ??
        generateIdempotencyKey({
          scope: request.scope,
          workflowId: request.workflowId,
          operationId: request.operationId,
          qualifier: request.qualifier,
        });
    } catch (err) {
      return {
        earlyOutcome: buildInvalidRequestOutcome(
          'invalid',
          err instanceof Error ? err.message : String(err),
        ),
      };
    }

    const validation = validateIdempotencyKey(key);
    if (!validation.valid) {
      return {
        earlyOutcome: buildInvalidRequestOutcome(key, validation.errors.join(' ')),
      };
    }

    const fp = computeRequestFingerprint(request.payload, {
      scope: request.scope,
      workflowId: request.workflowId,
      operationId: request.operationId,
      fingerprintedFields: request.fingerprintedFields,
    });

    return {
      idempotencyKey: key,
      fingerprint: fp.fingerprint,
      includedFields: fp.includedFields,
    };
  }

  private async acquireOptionalLock(
    request: IdempotencyRequest,
  ): Promise<LockLease | null | 'conflict'> {
    if (!this.lockManager) return null;
    const acq = await this.lockManager.acquire(request.workflowId, request.workerId, {
      leaseDurationMs: request.processingLeaseMs ?? DEFAULT_PROCESSING_LEASE_MS,
      reason: `idempotency:${request.operationId}`,
    });
    if (!acq.acquired) {
      return 'conflict';
    }
    return acq.lease;
  }

  private async claimRecordAtomically(
    idempotencyKey: string,
    fingerprint: string,
    includedFields: string[],
    request: IdempotencyRequest,
    fencingToken: number | null,
  ): Promise<ClaimResult> {
    const readRes = await this.store.getRecord(idempotencyKey);
    if (readRes.status === 'error') {
      return {
        claimed: false,
        earlyOutcome: buildStorageErrorOutcome(
          idempotencyKey,
          readRes.error.code,
          readRes.error.message,
          readRes.error.outcomeUncertain,
        ),
      };
    }

    const nowMs = this.store.nowMs();
    const leaseMs = request.processingLeaseMs ?? DEFAULT_PROCESSING_LEASE_MS;
    let existing = readRes.record;

    // 1. No existing record: atomically insert as pending, then claim to processing.
    if (!existing) {
      const pending = createPendingIdempotencyRecord({
        idempotencyKey,
        workflowId: request.workflowId,
        operationId: request.operationId,
        scope: request.scope,
        requestFingerprint: fingerprint,
        fingerprintedFields: includedFields,
        nowMs,
        retentionMs: request.retentionMs,
        protocol: request.protocol,
        network: request.network,
      });

      const createRes = await this.store.createIfAbsent(pending);
      if (createRes.status === 'error') {
        return {
          claimed: false,
          earlyOutcome: buildStorageErrorOutcome(
            idempotencyKey,
            createRes.error.code,
            createRes.error.message,
            createRes.error.outcomeUncertain,
          ),
        };
      }
      if (createRes.status === 'committed') {
        existing = createRes.record;
      } else {
        existing = createRes.current;
        if (!existing) {
          return {
            claimed: false,
            earlyOutcome: buildStorageErrorOutcome(
              idempotencyKey,
              'cas_conflict',
              'Concurrent insert conflict without existing record.',
              false,
            ),
          };
        }
      }
    }

    // 2. Reject key reuse if request fingerprint differs.
    if (existing.requestFingerprint !== fingerprint) {
      this.store.recordMetric('duplicateRequestsDetected');
      this.store.recordMetric('conflictingKeyReuseAttempts');
      this.store.recordMetric('duplicateExecutionsPrevented');
      return {
        claimed: false,
        earlyOutcome: buildKeyConflictOutcome(existing),
      };
    }

    // 3. Completed operation: return stored result immediately.
    if (existing.status === 'completed') {
      this.store.recordMetric('duplicateRequestsDetected');
      this.store.recordMetric('duplicateExecutionsPrevented');
      this.store.recordMetric('completedOperationReuses');
      return {
        claimed: false,
        earlyOutcome: buildCompletedOutcome(existing, true),
      };
    }

    // 4. Evaluate non-completed states.
    if (existing.attemptCount > 0 || existing.status !== 'pending') {
      this.store.recordMetric('duplicateRequestsDetected');
    }

    const eligibility = evaluateRetryEligibility(existing, nowMs, this.retryPolicy);
    if (!eligibility.eligible) {
      this.store.recordMetric('duplicateExecutionsPrevented');
      if (existing.status === 'processing') {
        this.store.recordMetric('processingConflicts');
        return {
          claimed: false,
          earlyOutcome: buildInProgressOutcome(existing, eligibility.reason),
        };
      }
      if (existing.status === 'manual_review_required') {
        return {
          claimed: false,
          earlyOutcome: buildManualReviewOutcome(existing, eligibility.reason),
        };
      }
      if (
        existing.status === 'outcome_unknown' ||
        eligibility.requiresReconciliation
      ) {
        return {
          claimed: false,
          earlyOutcome: buildOutcomeUnknown(
            existing.idempotencyKey,
            existing.attemptCount,
            existing.submission.state,
            existing.submission.txHash,
            eligibility.reason,
          ),
        };
      }
      if (existing.status === 'failed') {
        if (eligibility.requiresManualReview) {
          return {
            claimed: false,
            earlyOutcome: buildManualReviewOutcome(existing, eligibility.reason),
          };
        }
        return {
          claimed: false,
          earlyOutcome: buildFailureOutcome(
            existing,
            false,
            existing.failureInfo?.code ?? 'permanent_failure',
            eligibility.reason,
          ),
        };
      }
    }

    // 5. Atomically claim pending / retry-eligible record via CAS.
    const nextAttemptNumber = existing.attemptCount + 1;
    const claimedRecord: IdempotencyRecord = {
      ...existing,
      status: 'processing',
      version: existing.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      attemptCount: nextAttemptNumber,
      processingOwnerId: request.workerId,
      processingLeaseExpiresAtMs: nowMs + leaseMs,
      processingLeaseExpiresAtUtc: toUtcIso(nowMs + leaseMs),
      fencingToken,
      attempts: [
        ...existing.attempts,
        {
          attemptNumber: nextAttemptNumber,
          workerId: request.workerId,
          startedAtMs: nowMs,
          startedAtUtc: toUtcIso(nowMs),
          finishedAtMs: null,
          finishedAtUtc: null,
          outcome: 'in_progress',
          detail: `Claimed by worker "${request.workerId}".`,
        },
      ],
    };

    const claimWrite = await this.store.compareAndSet(
      idempotencyKey,
      existing.version,
      claimedRecord,
    );
    if (claimWrite.status === 'error') {
      return {
        claimed: false,
        earlyOutcome: buildStorageErrorOutcome(
          idempotencyKey,
          claimWrite.error.code,
          claimWrite.error.message,
          claimWrite.error.outcomeUncertain,
        ),
      };
    }
    if (claimWrite.status === 'conflict') {
      this.store.recordMetric('duplicateRequestsDetected');
      this.store.recordMetric('duplicateExecutionsPrevented');
      this.store.recordMetric('processingConflicts');
      const current = claimWrite.current;
      return {
        claimed: false,
        earlyOutcome: current
          ? buildInProgressOutcome(
              current,
              `Concurrent worker claimed "${idempotencyKey}" first (owner="${current.processingOwnerId ?? 'unknown'}").`,
            )
          : buildStorageErrorOutcome(
              idempotencyKey,
              'cas_conflict',
              'Concurrent modification during claim.',
              false,
            ),
      };
    }

    return { claimed: true, record: claimWrite.record };
  }

  private async persistOperationFailure(
    active: IdempotencyRecord,
    error: unknown,
  ): Promise<IdempotencyExecutionOutcome<never>> {
    const nowMs = this.store.nowMs();
    const code =
      error instanceof ClassifiedOperationError ? error.code : 'execution_error';
    const retryable =
      error instanceof ClassifiedOperationError
        ? error.retryable
        : this.retryPolicy.retryableFailureCodes.includes(code);
    const rawMsg = error instanceof Error ? error.message : String(error);
    const safeMsg = redactSensitiveText(rawMsg);

    const failedRecord: IdempotencyRecord = {
      ...active,
      status: 'failed',
      version: active.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      processingOwnerId: null,
      processingLeaseExpiresAtMs: null,
      processingLeaseExpiresAtUtc: null,
      failureInfo: {
        code,
        message: safeMsg,
        retryable,
        occurredAtUtc: toUtcIso(nowMs),
      },
      attempts: active.attempts.map((a, idx) =>
        idx === active.attempts.length - 1
          ? {
              ...a,
              finishedAtMs: nowMs,
              finishedAtUtc: toUtcIso(nowMs),
              outcome: retryable ? 'failed_retryable' : 'failed_permanent',
              detail: safeMsg,
            }
          : a,
      ),
    };

    const writeRes = await this.store.compareAndSet(
      active.idempotencyKey,
      active.version,
      failedRecord,
    );
    if (writeRes.status !== 'committed') {
      return buildOutcomeUnknown(
        active.idempotencyKey,
        active.attemptCount,
        active.submission.state,
        active.submission.txHash,
        'Operation failed and persisting failure state also failed; do NOT auto-retry.',
      );
    }

    return buildFailureOutcome(writeRes.record, retryable, code, safeMsg);
  }

  private async persistUnknownSubmission(
    active: IdempotencyRecord,
    txHash: string,
    detail: string,
  ): Promise<IdempotencyExecutionOutcome<never>> {
    const nowMs = this.store.nowMs();
    const safeDetail = redactSensitiveText(detail);

    const unknownRecord: IdempotencyRecord = {
      ...active,
      status: 'outcome_unknown',
      version: active.version + 1,
      updatedAtMs: nowMs,
      updatedAtUtc: toUtcIso(nowMs),
      processingOwnerId: null,
      processingLeaseExpiresAtMs: null,
      processingLeaseExpiresAtUtc: null,
      attempts: active.attempts.map((a, idx) =>
        idx === active.attempts.length - 1
          ? {
              ...a,
              finishedAtMs: nowMs,
              finishedAtUtc: toUtcIso(nowMs),
              outcome: 'outcome_unknown',
              detail: safeDetail,
            }
          : a,
      ),
      submission: {
        ...active.submission,
        state: 'outcome_unknown',
        txHash,
        lastSubmittedAtUtc: toUtcIso(nowMs),
        submissionAttempts: [
          ...active.submission.submissionAttempts,
          {
            attemptNumber: active.attemptCount,
            attemptedAtUtc: toUtcIso(nowMs),
            txHash,
            protocol: active.submission.protocol,
            responseState: 'outcome_unknown',
            detail: safeDetail,
          },
        ],
      },
    };

    const writeRes = await this.store.compareAndSet(
      active.idempotencyKey,
      active.version,
      unknownRecord,
    );
    const target = writeRes.status === 'committed' ? writeRes.record : active;
    return buildOutcomeUnknown(
      target.idempotencyKey,
      target.attemptCount,
      'outcome_unknown',
      txHash,
      safeDetail,
    );
  }
}