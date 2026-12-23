/**
 * Shared models and contracts for application-level Stellar transaction
 * workflow distributed locking and concurrent execution coordination (ISSUE-479).
 *
 * Application-level concurrency control only. Distributed locks do NOT replace
 * Stellar account sequence-number management, transaction authorization, or
 * ledger-level validation.
 */

export const DISTRIBUTED_LOCK_DISCLAIMER =
  'Application-level workflow locking only. Distributed locks coordinate off-chain ' +
  'workers and do NOT replace Stellar account sequence numbers, transaction signing ' +
  'authorization, or ledger-level validation. The included InMemoryLockStore is a ' +
  'single-process demonstration adapter and is NOT safe for multi-process production use.';

export const DEFAULT_LEASE_DURATION_MS = 30_000;
export const DEFAULT_ACQUIRE_TIMEOUT_MS = 0;
export const DEFAULT_RETRY_INTERVAL_MS = 100;
export const DEFAULT_ABANDON_THRESHOLD_MS = 5_000;

export type LockStatus = 'active' | 'released' | 'expired' | 'abandoned';

export type LockOwnershipEventAction =
  | 'acquired'
  | 'renewed'
  | 'released'
  | 'expired'
  | 'expired_on_release'
  | 'abandoned_detected'
  | 'recovered';

export interface LockOwnershipHistoryEntry {
  eventId: string;
  action: LockOwnershipEventAction;
  ownerId: string;
  fencingToken: number;
  timestampMs: number;
  timestampUtc: string;
  detail: string;
}

export interface LockRecord {
  workflowId: string;
  ownerId: string;
  status: LockStatus;
  /** Optimistic CAS revision counter starting at 1 on initial creation. */
  version: number;
  /** Strictly monotonically increasing token assigned on every acquisition/recovery. */
  fencingToken: number;
  acquiredAtMs: number;
  acquiredAtUtc: string;
  expiresAtMs: number;
  expiresAtUtc: string;
  renewalCount: number;
  lastRenewedAtMs: number | null;
  lastRenewedAtUtc: string | null;
  releasedAtMs: number | null;
  releasedAtUtc: string | null;
  releaseReason: string | null;
  ownershipHistory: LockOwnershipHistoryEntry[];
}

/** Returned to a worker holding a successfully acquired or renewed lease. */
export interface LockLease {
  workflowId: string;
  ownerId: string;
  fencingToken: number;
  version: number;
  acquiredAtMs: number;
  acquiredAtUtc: string;
  expiresAtMs: number;
  expiresAtUtc: string;
  renewalCount: number;
}

export interface LockValidationResult {
  valid: boolean;
  errors: string[];
}

/** Authoritative clock contract (never rely solely on worker-local clocks). */
export interface StoreClock {
  nowMs(): number;
}

export type SleepFn = (ms: number) => Promise<void>;

export type StoreErrorCode = 'storage_unavailable' | 'storage_uncertain';

export interface StoreOperationError {
  code: StoreErrorCode;
  operation: 'get' | 'cas' | 'list' | 'next_token';
  message: string;
  /** True when the write outcome could not be confirmed by storage. */
  outcomeUncertain: boolean;
}

export type CasWriteResult =
  | { status: 'committed'; record: LockRecord }
  | { status: 'conflict'; current: LockRecord | null }
  | { status: 'error'; error: StoreOperationError };

export type ReadLockResult =
  | { status: 'ok'; record: LockRecord | null }
  | { status: 'error'; error: StoreOperationError };

export type TokenAllocationResult =
  | { status: 'ok'; token: number }
  | { status: 'error'; error: StoreOperationError };

export interface LockStoreMetrics {
  acquisitionConflicts: number;
  expiredLockCount: number;
  recoveredLockCount: number;
  renewalCount: number;
  storageErrors: number;
  uncertainStorageResponses: number;
}

export type FaultMode = 'none' | 'storage_unavailable' | 'storage_uncertain';

export interface FaultInjectionConfig {
  getMode?: FaultMode;
  casMode?: FaultMode;
  tokenMode?: FaultMode;
  /** Optional countdown; once zero, fault auto-clears back to 'none'. */
  remainingFailures?: number;
}

export interface LockStore {
  /** Authoritative store timestamp in epoch milliseconds. */
  nowMs(): number;
  getLock(workflowId: string): Promise<ReadLockResult>;
  listLocks(): Promise<LockRecord[]>;
  nextFencingToken(): Promise<TokenAllocationResult>;
  /**
   * Atomically creates or replaces a lock record only when the stored version
   * equals `expectedVersion` (`null` means no record may exist yet).
   */
  compareAndSet(
    workflowId: string,
    expectedVersion: number | null,
    nextRecord: LockRecord,
  ): Promise<CasWriteResult>;
  recordConflict(workflowId: string): void;
  recordExpiration(workflowId: string): void;
  recordRecovery(workflowId: string): void;
  getMetrics(workflowId?: string): LockStoreMetrics;
}

export interface AcquireLockOptions {
  leaseDurationMs?: number;
  acquireTimeoutMs?: number;
  retryIntervalMs?: number;
  reason?: string;
}

export type AcquireFailureReason =
  | 'lock_held'
  | 'timeout'
  | 'invalid_request'
  | 'invalid_lock_record'
  | 'storage_unavailable'
  | 'storage_uncertain';

export type AcquireLockResult =
  | {
      acquired: true;
      lease: LockLease;
      record: LockRecord;
      attempts: number;
      conflicts: number;
    }
  | {
      acquired: false;
      reason: AcquireFailureReason;
      attempts: number;
      conflicts: number;
      currentOwnerId: string | null;
      currentExpiresAtUtc: string | null;
      error?: StoreOperationError;
      /** Lock failures must never automatically trigger transaction resubmission. */
      allowAutomaticResubmission: false;
      detail: string;
    };

export interface RenewLockOptions {
  leaseDurationMs?: number;
}

export type RenewFailureReason =
  | 'lock_not_found'
  | 'not_owner'
  | 'stale_fencing_token'
  | 'lock_expired'
  | 'lock_released'
  | 'concurrent_modification'
  | 'invalid_request'
  | 'invalid_lock_record'
  | 'storage_unavailable'
  | 'storage_uncertain';

export type RenewLockResult =
  | {
      renewed: true;
      lease: LockLease;
      record: LockRecord;
    }
  | {
      renewed: false;
      reason: RenewFailureReason;
      error?: StoreOperationError;
      /** Renewal failure means the worker must halt protected writes. */
      mustHaltProtectedWork: true;
      allowAutomaticResubmission: false;
      detail: string;
    };

export interface ReleaseLockOptions {
  reason?: string;
}

export type ReleaseFailureReason =
  | 'lock_not_found'
  | 'not_owner'
  | 'stale_fencing_token'
  | 'lock_expired'
  | 'concurrent_modification'
  | 'invalid_request'
  | 'invalid_lock_record'
  | 'storage_unavailable'
  | 'storage_uncertain';

export type ReleaseLockResult =
  | {
      released: true;
      alreadyReleased: boolean;
      record: LockRecord;
      detail: string;
    }
  | {
      released: false;
      alreadyReleased: boolean;
      reason: ReleaseFailureReason;
      error?: StoreOperationError;
      record?: LockRecord;
      detail: string;
    };

export interface ExpiredLockReport {
  workflowId: string;
  previousOwnerId: string;
  fencingToken: number;
  status: LockStatus;
  expiresAtUtc: string;
  overdueMs: number;
  isAbandoned: boolean;
}

export interface LockRecoveryOptions {
  leaseDurationMs?: number;
  abandonThresholdMs?: number;
  reason?: string;
}

export type RecoveryFailureReason =
  | 'lock_not_found'
  | 'lock_still_active'
  | 'concurrent_modification'
  | 'invalid_request'
  | 'invalid_lock_record'
  | 'storage_unavailable'
  | 'storage_uncertain';

export type LockRecoveryResult =
  | {
      recovered: true;
      previousOwnerId: string;
      previousFencingToken: number;
      lease: LockLease;
      record: LockRecord;
    }
  | {
      recovered: false;
      reason: RecoveryFailureReason;
      error?: StoreOperationError;
      detail: string;
    };

export interface ProtectedWorkflowState {
  workflowId: string;
  stage: string;
  stateVersion: number;
  lastUpdatedBy: string;
  lastFencingToken: number;
  lastOperationId: string;
  updatedAtUtc: string;
  payload: Record<string, unknown>;
}

export interface FencedWriteRequest {
  workflowId: string;
  ownerId: string;
  fencingToken: number;
  operationId: string;
  stage: string;
  timestampMs: number;
  payload?: Record<string, unknown>;
  /** Optional strict check verifying the token matches the active unexpired lock. */
  requireActiveLeaseCheck?: boolean;
}

export type FencedWriteResult =
  | { accepted: true; state: ProtectedWorkflowState }
  | {
      accepted: false;
      reason: 'invalid_fencing_token' | 'stale_fencing_token' | 'superseded_by_active_lock';
      receivedToken: number;
      highestAcceptedToken: number;
      detail: string;
    };

export interface IdempotencyGuard {
  hasCompleted(operationKey: string): boolean;
  getCompletedResult<T>(operationKey: string): T | undefined;
  markCompleted<T>(operationKey: string, result: T): void;
}

export interface WorkerExecutionContext {
  lease: LockLease;
  renewLease: (leaseDurationMs?: number) => Promise<RenewLockResult>;
  isLeaseStillValid: () => boolean;
}

export interface WorkerExecutionOptions<T> {
  workflowId: string;
  workerId: string;
  operationId: string;
  stage: string;
  acquireOptions?: AcquireLockOptions;
  /** Set false to simulate an interrupted worker that exits without releasing. */
  releaseOnFinish?: boolean;
  /** If true, asks the protected resource to also verify active lease ownership. */
  strictActiveLeaseCheck?: boolean;
  execute: (ctx: WorkerExecutionContext) => Promise<{
    result: T;
    payload?: Record<string, unknown>;
  }>;
}

export type WorkerOutcomeStatus =
  | 'completed'
  | 'skipped_duplicate'
  | 'lock_not_acquired'
  | 'stale_fencing_token_rejected'
  | 'operation_failed';

export interface WorkerExecutionOutcome<T> {
  status: WorkerOutcomeStatus;
  workflowId: string;
  workerId: string;
  operationId: string;
  fencingToken: number | null;
  result?: T;
  previousResult?: T;
  state?: ProtectedWorkflowState;
  releaseOutcome?: ReleaseLockResult;
  /** Lock or fenced-write failures must NEVER trigger automatic tx resubmission. */
  allowAutomaticResubmission: false;
  detail: string;
}

export interface WorkflowLockDiagnostics {
  workflowId: string;
  currentOwner: string | null;
  status: LockStatus | 'unlocked';
  acquiredAtUtc: string | null;
  expiresAtUtc: string | null;
  currentFencingToken: number | null;
  highestResourceFencingToken: number;
  renewalCount: number;
  acquisitionConflicts: number;
  expiredLockCount: number;
  recoveredLockCount: number;
  rejectedStaleOperations: number;
  ownershipHistoryCount: number;
  lastReleaseReason: string | null;
}

export interface LockDiagnosticsReport {
  reportId: string;
  generatedAtUtc: string;
  totals: {
    trackedWorkflows: number;
    activeLocks: number;
    expiredOrAbandonedLocks: number;
    acquisitionConflicts: number;
    expiredLockCount: number;
    recoveredLockCount: number;
    rejectedStaleOperations: number;
    storageErrors: number;
    uncertainStorageResponses: number;
  };
  workflows: WorkflowLockDiagnostics[];
  disclaimer: string;
}