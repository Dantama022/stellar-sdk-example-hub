/**
 * Builds consistent, secret-redacted IdempotencyExecutionOutcome envelopes
 * across reuse, conflict, in-progress, failure, and unknown states (ISSUE-480).
 */
import { redactSensitiveText } from './request-fingerprint';
import {
  IdempotencyExecutionOutcome,
  IdempotencyRecord,
  SubmissionState,
} from './types';

export function buildCompletedOutcome<T>(
  record: IdempotencyRecord,
  reused: boolean,
  detail?: string,
): IdempotencyExecutionOutcome<T> {
  return {
    kind: 'completed',
    idempotencyKey: record.idempotencyKey,
    reused,
    attemptCount: record.attemptCount,
    submissionState: record.submission.state,
    txHash: record.submission.txHash,
    result: record.storedResult?.payload as T | undefined,
    resultRef: record.storedResult?.resultRef,
    detail:
      detail ??
      (reused
        ? `Returned stored result for completed operation "${record.idempotencyKey}".`
        : `Operation "${record.idempotencyKey}" completed and result stored.`),
    allowAutomaticResubmission: false,
    requiresReconciliation: false,
    requiresManualReview: false,
    retryable: false,
  };
}

export function buildInProgressOutcome(
  record: IdempotencyRecord,
  detail?: string,
): IdempotencyExecutionOutcome<never> {
  const isAcceptedPending =
    record.submission.state === 'accepted_pending_confirmation';
  return {
    kind: isAcceptedPending ? 'accepted_pending_confirmation' : 'in_progress',
    idempotencyKey: record.idempotencyKey,
    reused: false,
    attemptCount: record.attemptCount,
    submissionState: record.submission.state,
    txHash: record.submission.txHash,
    detail:
      detail ??
      (isAcceptedPending
        ? `Transaction ${record.submission.txHash ?? ''} was accepted and awaits ledger confirmation.`
        : `Operation "${record.idempotencyKey}" is currently being processed by "${record.processingOwnerId ?? 'another worker'}".`),
    allowAutomaticResubmission: false,
    requiresReconciliation: isAcceptedPending,
    requiresManualReview: false,
    retryable: false,
  };
}

export function buildKeyConflictOutcome(
  record: IdempotencyRecord,
): IdempotencyExecutionOutcome<never> {
  return {
    kind: 'key_conflict',
    idempotencyKey: record.idempotencyKey,
    reused: false,
    attemptCount: record.attemptCount,
    submissionState: record.submission.state,
    txHash: record.submission.txHash,
    errorCode: 'request_fingerprint_mismatch',
    detail:
      `Idempotency key "${record.idempotencyKey}" was already registered with a different request fingerprint.`,
    allowAutomaticResubmission: false,
    requiresReconciliation: false,
    requiresManualReview: false,
    retryable: false,
  };
}

export function buildFailureOutcome(
  record: IdempotencyRecord,
  retryable: boolean,
  errorCode: string,
  detail: string,
): IdempotencyExecutionOutcome<never> {
  return {
    kind: retryable ? 'retryable_failure' : 'permanent_failure',
    idempotencyKey: record.idempotencyKey,
    reused: false,
    attemptCount: record.attemptCount,
    submissionState: record.submission.state,
    txHash: record.submission.txHash,
    errorCode,
    detail: redactSensitiveText(detail),
    allowAutomaticResubmission: false,
    requiresReconciliation: false,
    requiresManualReview: false,
    retryable,
  };
}

export function buildOutcomeUnknown(
  idempotencyKey: string,
  attemptCount: number,
  submissionState: SubmissionState,
  txHash: string | null,
  detail: string,
): IdempotencyExecutionOutcome<never> {
  return {
    kind: 'outcome_unknown',
    idempotencyKey,
    reused: false,
    attemptCount,
    submissionState,
    txHash,
    detail: redactSensitiveText(detail),
    allowAutomaticResubmission: false,
    requiresReconciliation: true,
    requiresManualReview: false,
    retryable: false,
  };
}

export function buildManualReviewOutcome(
  record: IdempotencyRecord,
  detail: string,
): IdempotencyExecutionOutcome<never> {
  return {
    kind: 'manual_review_required',
    idempotencyKey: record.idempotencyKey,
    reused: false,
    attemptCount: record.attemptCount,
    submissionState: record.submission.state,
    txHash: record.submission.txHash,
    detail: redactSensitiveText(detail),
    allowAutomaticResubmission: false,
    requiresReconciliation: false,
    requiresManualReview: true,
    retryable: false,
  };
}

export function buildStorageErrorOutcome(
  idempotencyKey: string,
  errorCode: string,
  detail: string,
  outcomeUncertain: boolean,
): IdempotencyExecutionOutcome<never> {
  return {
    kind: outcomeUncertain ? 'outcome_unknown' : 'storage_error',
    idempotencyKey,
    reused: false,
    attemptCount: 0,
    submissionState: outcomeUncertain ? 'outcome_unknown' : 'not_prepared',
    txHash: null,
    errorCode,
    detail: redactSensitiveText(detail),
    allowAutomaticResubmission: false,
    requiresReconciliation: outcomeUncertain,
    requiresManualReview: false,
    retryable: false,
  };
}

export function buildInvalidRequestOutcome(
  idempotencyKey: string,
  detail: string,
): IdempotencyExecutionOutcome<never> {
  return {
    kind: 'invalid_request',
    idempotencyKey,
    reused: false,
    attemptCount: 0,
    submissionState: 'not_prepared',
    txHash: null,
    errorCode: 'invalid_request',
    detail: redactSensitiveText(detail),
    allowAutomaticResubmission: false,
    requiresReconciliation: false,
    requiresManualReview: false,
    retryable: false,
  };
}