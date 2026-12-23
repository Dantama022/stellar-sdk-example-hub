/**
 * Distributed idempotency store interface and single-process demonstration
 * InMemoryIdempotencyStore adapter with atomic create-if-absent, CAS updates,
 * fault injection, and retention protection for unresolved records (ISSUE-480).
 *
 * WARNING: InMemoryIdempotencyStore simulates atomic uniqueness and CAS in
 * memory within one Node.js process. Multi-process production deployments
 * MUST implement IdempotencyStore against a durable, strongly consistent
 * backend with UNIQUE(idempotency_key) and conditional CAS transactions.
 */
import { createSystemClock } from '../workflow-distributed-locking';
import {
  cloneIdempotencyRecord,
  isUnresolvedRecord,
} from './idempotency-record';
import {
  IdempotencyFaultConfig,
  IdempotencyRecord,
  IdempotencyStore,
  IdempotencyStoreMetrics,
  ReadRecordResult,
  RetentionCleanupResult,
  StoreClock,
  StoreOperationError,
  WriteRecordResult,
} from './types';

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly records = new Map<string, IdempotencyRecord>();
  private readonly clock: StoreClock;
  private fault: IdempotencyFaultConfig = {};
  private metrics: IdempotencyStoreMetrics = {
    duplicateRequestsDetected: 0,
    duplicateExecutionsPrevented: 0,
    completedOperationReuses: 0,
    conflictingKeyReuseAttempts: 0,
    processingConflicts: 0,
    recoveryAttempts: 0,
    expiredRecordsDeleted: 0,
    unresolvedProtectedFromExpiry: 0,
    storageErrors: 0,
    uncertainStorageResponses: 0,
  };

  constructor(clock: StoreClock = createSystemClock()) {
    this.clock = clock;
  }

  setFaultInjection(config: IdempotencyFaultConfig): void {
    this.fault = { ...config };
  }

  clearFaultInjection(): void {
    this.fault = {};
  }

  nowMs(): number {
    return this.clock.nowMs();
  }

  async getRecord(idempotencyKey: string): Promise<ReadRecordResult> {
    const err = this.consumeFault('get', this.fault.getMode);
    if (err) {
      return { status: 'error', error: err };
    }
    const existing = this.records.get(idempotencyKey);
    return {
      status: 'ok',
      record: existing ? cloneIdempotencyRecord(existing) : null,
    };
  }

  async listRecords(): Promise<IdempotencyRecord[]> {
    return [...this.records.values()]
      .sort((a, b) => a.idempotencyKey.localeCompare(b.idempotencyKey))
      .map(cloneIdempotencyRecord);
  }

  async createIfAbsent(record: IdempotencyRecord): Promise<WriteRecordResult> {
    const err = this.consumeFault('cas', this.fault.createMode ?? this.fault.casMode);
    if (err) {
      return { status: 'error', error: err };
    }

    const existing = this.records.get(record.idempotencyKey);
    if (existing) {
      return {
        status: 'conflict',
        current: cloneIdempotencyRecord(existing),
      };
    }

    const stored = cloneIdempotencyRecord(record);
    this.records.set(record.idempotencyKey, stored);
    return { status: 'committed', record: cloneIdempotencyRecord(stored) };
  }

  async compareAndSet(
    idempotencyKey: string,
    expectedVersion: number,
    nextRecord: IdempotencyRecord,
  ): Promise<WriteRecordResult> {
    const err = this.consumeFault('cas', this.fault.casMode);
    if (err) {
      return { status: 'error', error: err };
    }

    const existing = this.records.get(idempotencyKey);
    if (!existing || existing.version !== expectedVersion) {
      return {
        status: 'conflict',
        current: existing ? cloneIdempotencyRecord(existing) : null,
      };
    }

    const stored = cloneIdempotencyRecord(nextRecord);
    this.records.set(idempotencyKey, stored);
    return { status: 'committed', record: cloneIdempotencyRecord(stored) };
  }

  async cleanupExpired(nowMs = this.clock.nowMs()): Promise<RetentionCleanupResult> {
    const deletedKeys: string[] = [];
    const protectedUnresolvedKeys: string[] = [];
    const retainedActiveKeys: string[] = [];

    for (const [key, record] of [...this.records.entries()]) {
      if (nowMs < record.expiresAtMs) {
        retainedActiveKeys.push(key);
        continue;
      }

      // Critical retention rule: never purge unresolved or uncertain records.
      if (isUnresolvedRecord(record)) {
        protectedUnresolvedKeys.push(key);
        this.metrics.unresolvedProtectedFromExpiry += 1;
        continue;
      }

      this.records.delete(key);
      deletedKeys.push(key);
      this.metrics.expiredRecordsDeleted += 1;
    }

    return {
      deletedKeys: deletedKeys.sort(),
      protectedUnresolvedKeys: protectedUnresolvedKeys.sort(),
      retainedActiveKeys: retainedActiveKeys.sort(),
    };
  }

  recordMetric(
    metric:
      | 'duplicateRequestsDetected'
      | 'duplicateExecutionsPrevented'
      | 'completedOperationReuses'
      | 'conflictingKeyReuseAttempts'
      | 'processingConflicts'
      | 'recoveryAttempts',
  ): void {
    this.metrics[metric] += 1;
  }

  getMetrics(): IdempotencyStoreMetrics {
    return { ...this.metrics };
  }

  private consumeFault(
    operation: StoreOperationError['operation'],
    mode?: 'none' | 'storage_unavailable' | 'storage_uncertain',
  ): StoreOperationError | null {
    if (!mode || mode === 'none') {
      return null;
    }

    if (this.fault.remainingFailures !== undefined) {
      if (this.fault.remainingFailures <= 0) {
        this.fault = {};
        return null;
      }
      this.fault.remainingFailures -= 1;
      if (this.fault.remainingFailures === 0) {
        this.fault = {};
      }
    }

    this.metrics.storageErrors += 1;
    const outcomeUncertain = mode === 'storage_uncertain';
    if (outcomeUncertain) {
      this.metrics.uncertainStorageResponses += 1;
    }

    return {
      code: mode,
      operation,
      outcomeUncertain,
      message: outcomeUncertain
        ? `Uncertain storage response during ${operation}; do NOT assume operation failed or retry blindly.`
        : `Idempotency store unavailable during ${operation}.`,
    };
  }
}