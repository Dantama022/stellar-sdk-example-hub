/**
 * Lock storage clocks and single-process demonstration InMemoryLockStore.
 *
 * WARNING: InMemoryLockStore simulates atomic compare-and-set within one
 * Node.js process for local demos and tests. It MUST NOT be used as a
 * production distributed lock store across multiple workers or containers.
 */
import { FencingTokenSequence } from './fencing-token';
import { cloneLockRecord } from './lock-model';
import {
  CasWriteResult,
  FaultInjectionConfig,
  FaultMode,
  LockRecord,
  LockStore,
  LockStoreMetrics,
  ReadLockResult,
  StoreClock,
  StoreOperationError,
  TokenAllocationResult,
} from './types';

export interface DeterministicClock extends StoreClock {
  advanceMs(deltaMs: number): void;
  setNowMs(epochMs: number): void;
}

export function createSystemClock(): StoreClock {
  return { nowMs: () => Date.now() };
}

export function createDeterministicClock(startMs: number): DeterministicClock {
  let currentMs = startMs;
  return {
    nowMs: () => currentMs,
    advanceMs(deltaMs: number): void {
      if (!Number.isFinite(deltaMs) || deltaMs < 0) {
        throw new RangeError('advanceMs requires a non-negative finite number.');
      }
      currentMs += deltaMs;
    },
    setNowMs(epochMs: number): void {
      if (!Number.isFinite(epochMs)) {
        throw new RangeError('setNowMs requires a finite timestamp.');
      }
      currentMs = epochMs;
    },
  };
}

interface WorkflowMetricCounters {
  acquisitionConflicts: number;
  expiredLockCount: number;
  recoveredLockCount: number;
}

export class InMemoryLockStore implements LockStore {
  private readonly records = new Map<string, LockRecord>();
  private readonly clock: StoreClock;
  private readonly tokenSeq: FencingTokenSequence;
  private readonly perWorkflow = new Map<string, WorkflowMetricCounters>();
  private totalRenewalCount = 0;
  private storageErrors = 0;
  private uncertainStorageResponses = 0;
  private fault: FaultInjectionConfig = {};

  constructor(clock: StoreClock = createSystemClock(), initialToken = 0) {
    this.clock = clock;
    this.tokenSeq = new FencingTokenSequence(initialToken);
  }

  /** Configures deterministic fault injection for testing outages/uncertainty. */
  setFaultInjection(config: FaultInjectionConfig): void {
    this.fault = { ...config };
  }

  clearFaultInjection(): void {
    this.fault = {};
  }

  nowMs(): number {
    return this.clock.nowMs();
  }

  async getLock(workflowId: string): Promise<ReadLockResult> {
    const injected = this.consumeFault('get', this.fault.getMode);
    if (injected) {
      return { status: 'error', error: injected };
    }
    const existing = this.records.get(workflowId);
    return {
      status: 'ok',
      record: existing ? cloneLockRecord(existing) : null,
    };
  }

  async listLocks(): Promise<LockRecord[]> {
    return [...this.records.values()]
      .sort((a, b) => a.workflowId.localeCompare(b.workflowId))
      .map(cloneLockRecord);
  }

  async nextFencingToken(): Promise<TokenAllocationResult> {
    const injected = this.consumeFault('next_token', this.fault.tokenMode);
    if (injected) {
      return { status: 'error', error: injected };
    }
    return { status: 'ok', token: this.tokenSeq.next() };
  }

  async compareAndSet(
    workflowId: string,
    expectedVersion: number | null,
    nextRecord: LockRecord,
  ): Promise<CasWriteResult> {
    const injected = this.consumeFault('cas', this.fault.casMode);
    if (injected) {
      return { status: 'error', error: injected };
    }

    // Synchronous critical section models an atomic database CAS update.
    const current = this.records.get(workflowId) ?? null;
    if (expectedVersion === null) {
      if (current !== null) {
        return { status: 'conflict', current: cloneLockRecord(current) };
      }
    } else if (!current || current.version !== expectedVersion) {
      return {
        status: 'conflict',
        current: current ? cloneLockRecord(current) : null,
      };
    }

    const stored = cloneLockRecord(nextRecord);
    if (current && stored.renewalCount > current.renewalCount) {
      this.totalRenewalCount += stored.renewalCount - current.renewalCount;
    }
    this.records.set(workflowId, stored);
    return { status: 'committed', record: cloneLockRecord(stored) };
  }

  /** Synchronous helper for strict resource-side active-lease lookups in demos/tests. */
  inspectActiveOwner(
    workflowId: string,
  ): { ownerId: string; fencingToken: number; isActive: boolean } | null {
    const record = this.records.get(workflowId);
    if (!record) return null;
    const isActive = record.status === 'active' && this.clock.nowMs() < record.expiresAtMs;
    return {
      ownerId: record.ownerId,
      fencingToken: record.fencingToken,
      isActive,
    };
  }

  recordConflict(workflowId: string): void {
    this.ensureCounters(workflowId).acquisitionConflicts += 1;
  }

  recordExpiration(workflowId: string): void {
    this.ensureCounters(workflowId).expiredLockCount += 1;
  }

  recordRecovery(workflowId: string): void {
    this.ensureCounters(workflowId).recoveredLockCount += 1;
  }

  getMetrics(workflowId?: string): LockStoreMetrics {
    if (workflowId) {
      const c = this.perWorkflow.get(workflowId);
      const record = this.records.get(workflowId);
      return {
        acquisitionConflicts: c?.acquisitionConflicts ?? 0,
        expiredLockCount: c?.expiredLockCount ?? 0,
        recoveredLockCount: c?.recoveredLockCount ?? 0,
        renewalCount: record?.renewalCount ?? 0,
        storageErrors: this.storageErrors,
        uncertainStorageResponses: this.uncertainStorageResponses,
      };
    }

    let acquisitionConflicts = 0;
    let expiredLockCount = 0;
    let recoveredLockCount = 0;
    for (const c of this.perWorkflow.values()) {
      acquisitionConflicts += c.acquisitionConflicts;
      expiredLockCount += c.expiredLockCount;
      recoveredLockCount += c.recoveredLockCount;
    }

    return {
      acquisitionConflicts,
      expiredLockCount,
      recoveredLockCount,
      renewalCount: this.totalRenewalCount,
      storageErrors: this.storageErrors,
      uncertainStorageResponses: this.uncertainStorageResponses,
    };
  }

  private ensureCounters(workflowId: string): WorkflowMetricCounters {
    let entry = this.perWorkflow.get(workflowId);
    if (!entry) {
      entry = {
        acquisitionConflicts: 0,
        expiredLockCount: 0,
        recoveredLockCount: 0,
      };
      this.perWorkflow.set(workflowId, entry);
    }
    return entry;
  }

  private consumeFault(
    operation: StoreOperationError['operation'],
    mode?: FaultMode,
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

    this.storageErrors += 1;
    const outcomeUncertain = mode === 'storage_uncertain';
    if (outcomeUncertain) {
      this.uncertainStorageResponses += 1;
    }

    return {
      code: mode,
      operation,
      outcomeUncertain,
      message: outcomeUncertain
        ? `Uncertain response during store.${operation}; ownership state must NOT be assumed.`
        : `Lock storage unavailable during store.${operation}.`,
    };
  }
}