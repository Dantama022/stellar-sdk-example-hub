/**
 * Factory, cloning, validation, and lifecycle helper functions for
 * IdempotencyRecord objects (ISSUE-480).
 */
import {
  DEFAULT_RETENTION_MS,
  IdempotencyRecord,
  IdempotencyStatus,
  RpcProtocol,
  StellarNetworkName,
  SubmissionState,
} from './types';

export const UNRESOLVED_IDEMPOTENCY_STATUSES: ReadonlySet<IdempotencyStatus> = new Set([
  'pending',
  'processing',
  'outcome_unknown',
  'manual_review_required',
]);

export const TERMINAL_IDEMPOTENCY_STATUSES: ReadonlySet<IdempotencyStatus> = new Set([
  'completed',
]);

const VALID_SUBMISSION_STATES = new Set<SubmissionState>([
  'not_prepared',
  'prepared',
  'accepted_pending_confirmation',
  'confirmed',
  'rejected',
  'outcome_unknown',
]);

export function toUtcIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

export function isUnresolvedRecord(record: IdempotencyRecord): boolean {
  if (UNRESOLVED_IDEMPOTENCY_STATUSES.has(record.status)) {
    return true;
  }
  // A failed record with an unresolved on-chain submission MUST NOT be purged.
  if (
    record.submission.state === 'prepared' ||
    record.submission.state === 'accepted_pending_confirmation' ||
    record.submission.state === 'outcome_unknown'
  ) {
    return true;
  }
  return false;
}

export function cloneIdempotencyRecord(record: IdempotencyRecord): IdempotencyRecord {
  return {
    ...record,
    fingerprintedFields: [...record.fingerprintedFields],
    attempts: record.attempts.map((a) => ({ ...a })),
    storedResult: record.storedResult ? { ...record.storedResult } : null,
    failureInfo: record.failureInfo ? { ...record.failureInfo } : null,
    submission: {
      ...record.submission,
      submissionAttempts: record.submission.submissionAttempts.map((s) => ({ ...s })),
    },
    recoveryHistory: record.recoveryHistory.map((r) => ({ ...r })),
  };
}

export interface CreateIdempotencyRecordInput {
  idempotencyKey: string;
  workflowId: string;
  operationId: string;
  scope: IdempotencyRecord['scope'];
  requestFingerprint: string;
  fingerprintedFields: readonly string[];
  nowMs: number;
  retentionMs?: number;
  protocol?: RpcProtocol;
  network?: StellarNetworkName;
}

export function createPendingIdempotencyRecord(
  input: CreateIdempotencyRecordInput,
): IdempotencyRecord {
  const retentionMs = input.retentionMs ?? DEFAULT_RETENTION_MS;
  if (!Number.isFinite(retentionMs) || retentionMs <= 0) {
    throw new RangeError('retentionMs must be a positive finite number.');
  }

  return {
    idempotencyKey: input.idempotencyKey,
    workflowId: input.workflowId,
    operationId: input.operationId,
    scope: input.scope,
    requestFingerprint: input.requestFingerprint,
    fingerprintedFields: [...input.fingerprintedFields],
    status: 'pending',
    version: 1,
    createdAtMs: input.nowMs,
    createdAtUtc: toUtcIso(input.nowMs),
    updatedAtMs: input.nowMs,
    updatedAtUtc: toUtcIso(input.nowMs),
    attemptCount: 0,
    attempts: [],
    processingOwnerId: null,
    processingLeaseExpiresAtMs: null,
    processingLeaseExpiresAtUtc: null,
    fencingToken: null,
    storedResult: null,
    failureInfo: null,
    submission: {
      state: 'not_prepared',
      protocol: input.protocol ?? 'horizon',
      network: input.network ?? 'testnet',
      txHash: null,
      ledger: null,
      resultCode: null,
      preparedAtUtc: null,
      lastSubmittedAtUtc: null,
      lastReconciledAtUtc: null,
      reconciliationCount: 0,
      submissionAttempts: [],
    },
    recoveryHistory: [],
    expiresAtMs: input.nowMs + retentionMs,
    expiresAtUtc: toUtcIso(input.nowMs + retentionMs),
  };
}

export function validateIdempotencyRecord(record: IdempotencyRecord): string[] {
  const errors: string[] = [];
  if (!record.idempotencyKey?.trim()) errors.push('Missing idempotencyKey.');
  if (!record.workflowId?.trim()) errors.push('Missing workflowId.');
  if (!record.operationId?.trim()) errors.push('Missing operationId.');
  if (!record.requestFingerprint?.trim()) errors.push('Missing requestFingerprint.');
  if (!Number.isSafeInteger(record.version) || record.version < 1) {
    errors.push('version must be a positive safe integer.');
  }
  if (!VALID_SUBMISSION_STATES.has(record.submission.state)) {
    errors.push(`Invalid submission state "${String(record.submission.state)}".`);
  }
  if (record.expiresAtMs <= record.createdAtMs) {
    errors.push('expiresAtMs must be greater than createdAtMs.');
  }
  return errors;
}