/**
 * Shared models and contracts for application-level Stellar transaction
 * workflow distributed idempotency and duplicate execution prevention (ISSUE-480).
 *
 * Application-level guarantees only. Idempotency keys and database locks are
 * NOT native Stellar protocol guarantees and do NOT prove that an ambiguous
 * transaction submission failed or was never accepted by the network.
 */
import type {
  FaultInjectionConfig,
  StoreClock,
  StoreOperationError,
} from '../workflow-distributed-locking';

export const IDEMPOTENCY_DISCLAIMER =
  'Application-level idempotency only. Idempotency keys and off-chain locks are ' +
  'NOT native Stellar protocol guarantees and cannot prove whether an uncertain ' +
  'submission reached the network. Reconcile using the transaction hash via ' +
  'Horizon or Soroban RPC before any retry or corrective action.';

export const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_PROCESSING_LEASE_MS = 30_000;

export type IdempotencyScope = 'workflow' | 'event' | 'transaction_submission';

export type IdempotencyStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'outcome_unknown'
  | 'manual_review_required';

export type SubmissionState =
  | 'not_prepared'
  | 'prepared'
  | 'accepted_pending_confirmation'
  | 'confirmed'
  | 'rejected'
  | 'outcome_unknown';

export type RpcProtocol = 'horizon' | 'soroban_rpc';

export type StellarNetworkName = 'testnet' | 'mainnet' | 'local';

export interface IdempotencyFailureInfo {
  code: string;
  message: string;
  retryable: boolean;
  occurredAtUtc: string;
}

export interface ExecutionAttemptRecord {
  attemptNumber: number;
  workerId: string;
  startedAtMs: number;
  startedAtUtc: string;
  finishedAtMs: number | null;
  finishedAtUtc: string | null;
  outcome:
    | 'in_progress'
    | 'completed'
    | 'failed_retryable'
    | 'failed_permanent'
    | 'outcome_unknown'
    | 'abandoned'
    | 'reconciled_confirmed'
    | 'reconciled_rejected';
  detail: string;
}

export interface RecoveryDecisionEntry {
  decisionId: string;
  timestampMs: number;
  timestampUtc: string;
  actor: string;
  action:
    | 'reclaim_abandoned_to_pending'
    | 'reclaim_abandoned_to_unknown'
    | 'reconcile_confirmed'
    | 'reconcile_pending_confirmation'
    | 'reconcile_rejected'
    | 'reconcile_unresolved'
    | 'escalate_manual_review'
    | 'manual_resolution';
  fromStatus: IdempotencyStatus;
  toStatus: IdempotencyStatus;
  reason: string;
}

export interface SubmissionAttemptRecord {
  attemptNumber: number;
  attemptedAtUtc: string;
  txHash: string;
  protocol: RpcProtocol;
  responseState: Exclude<SubmissionState, 'not_prepared' | 'prepared'>;
  detail: string;
}

export interface TransactionSubmissionRecord {
  state: SubmissionState;
  protocol: RpcProtocol;
  network: StellarNetworkName;
  txHash: string | null;
  ledger: number | null;
  resultCode: string | null;
  preparedAtUtc: string | null;
  lastSubmittedAtUtc: string | null;
  lastReconciledAtUtc: string | null;
  reconciliationCount: number;
  submissionAttempts: SubmissionAttemptRecord[];
}

export interface StoredResultEnvelope {
  resultRef: string;
  payload: unknown;
  storedAtUtc: string;
}

export interface IdempotencyRecord {
  idempotencyKey: string;
  workflowId: string;
  operationId: string;
  scope: IdempotencyScope;
  requestFingerprint: string;
  fingerprintedFields: string[];
  status: IdempotencyStatus;
  /** Optimistic CAS revision counter starting at 1. */
  version: number;
  createdAtMs: number;
  createdAtUtc: string;
  updatedAtMs: number;
  updatedAtUtc: string;
  attemptCount: number;
  attempts: ExecutionAttemptRecord[];
  processingOwnerId: string | null;
  processingLeaseExpiresAtMs: number | null;
  processingLeaseExpiresAtUtc: string | null;
  fencingToken: number | null;
  storedResult: StoredResultEnvelope | null;
  failureInfo: IdempotencyFailureInfo | null;
  submission: TransactionSubmissionRecord;
  recoveryHistory: RecoveryDecisionEntry[];
  /** Retention deadline; unresolved records MUST NOT be deleted even past expiry. */
  expiresAtMs: number;
  expiresAtUtc: string;
}

export interface IdempotencyKeyInput {
  scope: IdempotencyScope;
  workflowId: string;
  operationId: string;
  /** Optional non-secret disambiguator (e.g., event sequence or attempt batch ID). */
  qualifier?: string;
}

export interface IdempotencyKeyValidationResult {
  valid: boolean;
  errors: string[];
}

export interface RequestFingerprintResult {
  fingerprint: string;
  algorithm: 'sha256';
  includedFields: string[];
  excludedSensitiveFields: string[];
  canonicalPreview: string;
}

export interface IdempotencyStoreMetrics {
  duplicateRequestsDetected: number;
  duplicateExecutionsPrevented: number;
  completedOperationReuses: number;
  conflictingKeyReuseAttempts: number;
  processingConflicts: number;
  recoveryAttempts: number;
  expiredRecordsDeleted: number;
  unresolvedProtectedFromExpiry: number;
  storageErrors: number;
  uncertainStorageResponses: number;
}

export type ReadRecordResult =
  | { status: 'ok'; record: IdempotencyRecord | null }
  | { status: 'error'; error: StoreOperationError };

export type WriteRecordResult =
  | { status: 'committed'; record: IdempotencyRecord }
  | { status: 'conflict'; current: IdempotencyRecord | null }
  | { status: 'error'; error: StoreOperationError };

export interface RetentionCleanupResult {
  deletedKeys: string[];
  protectedUnresolvedKeys: string[];
  retainedActiveKeys: string[];
}

export interface IdempotencyStore {
  nowMs(): number;
  getRecord(idempotencyKey: string): Promise<ReadRecordResult>;
  listRecords(): Promise<IdempotencyRecord[]>;
  /** Atomically inserts `record` only if no record exists for `record.idempotencyKey`. */
  createIfAbsent(record: IdempotencyRecord): Promise<WriteRecordResult>;
  /** Atomically replaces record only when stored version equals `expectedVersion`. */
  compareAndSet(
    idempotencyKey: string,
    expectedVersion: number,
    nextRecord: IdempotencyRecord,
  ): Promise<WriteRecordResult>;
  /** Deletes only terminal records past `expiresAtMs`; preserves all unresolved records. */
  cleanupExpired(nowMs?: number): Promise<RetentionCleanupResult>;
  recordMetric(
    metric: keyof Omit<
      IdempotencyStoreMetrics,
      'expiredRecordsDeleted' | 'unresolvedProtectedFromExpiry' | 'storageErrors' | 'uncertainStorageResponses'
    >,
  ): void;
  getMetrics(): IdempotencyStoreMetrics;
}

export interface IdempotencyFaultConfig extends FaultInjectionConfig {
  createMode?: 'none' | 'storage_unavailable' | 'storage_uncertain';
}

export interface RetryPolicy {
  maxAttempts: number;
  retryableFailureCodes: readonly string[];
  baseBackoffMs: number;
  maxBackoffMs: number;
  abandonedProcessingGraceMs: number;
  escalateUnknownToManualReviewAfterReconciles: number;
}

export interface RetryEligibilityResult {
  eligible: boolean;
  requiresReconciliation: boolean;
  requiresManualReview: boolean;
  nextBackoffMs: number | null;
  reason: string;
}

export interface IdempotencyRequest {
  /** Optional caller-supplied key; generated deterministically when omitted. */
  idempotencyKey?: string;
  workflowId: string;
  operationId: string;
  scope: IdempotencyScope;
  workerId: string;
  /** Logical request parameters participating in SHA-256 fingerprinting. */
  payload: Record<string, unknown>;
  /** Optional explicit allowlist of top-level payload keys to fingerprint. */
  fingerprintedFields?: readonly string[];
  qualifier?: string;
  processingLeaseMs?: number;
  retentionMs?: number;
  protocol?: RpcProtocol;
  network?: StellarNetworkName;
}

export interface PreparedTransaction {
  txHash: string;
  protocol: RpcProtocol;
  network: StellarNetworkName;
  summary?: string;
}

export type SubmissionResponse =
  | {
      outcome: 'confirmed';
      txHash: string;
      ledger: number;
      resultCode?: string;
      resultPayload?: unknown;
    }
  | {
      outcome: 'accepted_pending_confirmation';
      txHash: string;
      detail: string;
    }
  | {
      outcome: 'rejected';
      txHash: string;
      resultCode: string;
      retryable: boolean;
      detail: string;
    }
  | {
      outcome: 'timeout_or_ambiguous';
      txHash: string;
      detail: string;
    };

export type ReconciliationLookupResult =
  | {
      status: 'confirmed';
      txHash: string;
      ledger: number;
      resultCode?: string;
      resultPayload?: unknown;
    }
  | {
      status: 'accepted_pending_confirmation';
      txHash: string;
      detail: string;
    }
  | {
      status: 'rejected';
      txHash: string;
      resultCode: string;
      retryable: boolean;
      detail: string;
    }
  | {
      status: 'not_found';
      txHash: string;
      detail: string;
    }
  | {
      status: 'lookup_error';
      txHash: string;
      detail: string;
    };

/** Adapter contract separating reconciliation from SDK/network specifics. */
export interface StellarSubmissionReconciler {
  readonly protocol: RpcProtocol;
  lookupTransaction(
    txHash: string,
    network: StellarNetworkName,
  ): Promise<ReconciliationLookupResult>;
}

export interface ReconciliationResult {
  reconciled: boolean;
  record: IdempotencyRecord | null;
  status: IdempotencyStatus | 'not_found';
  submissionState: SubmissionState | 'not_prepared';
  allowAutomaticResubmission: false;
  detail: string;
}

export type IdempotencyOutcomeKind =
  | 'completed'
  | 'in_progress'
  | 'accepted_pending_confirmation'
  | 'key_conflict'
  | 'retryable_failure'
  | 'permanent_failure'
  | 'outcome_unknown'
  | 'manual_review_required'
  | 'storage_error'
  | 'invalid_request';

export interface IdempotencyExecutionOutcome<T = unknown> {
  kind: IdempotencyOutcomeKind;
  idempotencyKey: string;
  reused: boolean;
  attemptCount: number;
  submissionState: SubmissionState;
  txHash: string | null;
  result?: T;
  resultRef?: string;
  errorCode?: string;
  detail: string;
  /** Ambiguous or active operations must never auto-resubmit transactions. */
  allowAutomaticResubmission: boolean;
  requiresReconciliation: boolean;
  requiresManualReview: boolean;
  retryable: boolean;
}

export interface IdempotencyDiagnosticsReport {
  reportId: string;
  generatedAtUtc: string;
  metrics: {
    totalRecords: number;
    duplicateRequestsDetected: number;
    duplicateExecutionsPrevented: number;
    completedOperationReuses: number;
    conflictingKeyReuseAttempts: number;
    processingConflicts: number;
    unknownTransactionOutcomes: number;
    recoveryAttempts: number;
    manualReviewCases: number;
    expiredRecordsDeleted: number;
    unresolvedProtectedFromExpiry: number;
    storageErrors: number;
    uncertainStorageResponses: number;
  };
  statusCounts: Record<IdempotencyStatus, number>;
  records: Array<{
    idempotencyKey: string;
    workflowId: string;
    operationId: string;
    scope: IdempotencyScope;
    status: IdempotencyStatus;
    attemptCount: number;
    submissionState: SubmissionState;
    txHash: string | null;
    expiresAtUtc: string;
    recoveryEntryCount: number;
  }>;
  disclaimer: string;
}

export type { StoreClock, StoreOperationError };