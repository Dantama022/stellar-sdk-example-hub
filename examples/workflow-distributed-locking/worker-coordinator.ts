/**
 * Coordinates concurrent workers executing protected workflow operations using
 * exclusive locks, resource-side fencing tokens, and an idempotency guard.
 *
 * Lock failures, stale tokens, and uncertain outcomes never automatically
 * resubmit Stellar transactions (ISSUE-479).
 */
import { FencedWorkflowStateStore } from './fencing-token';
import { WorkflowLockManager } from './lock-manager';
import {
  IdempotencyGuard,
  LockLease,
  ReleaseLockResult,
  WorkerExecutionOptions,
  WorkerExecutionOutcome,
} from './types';

/** Minimal in-memory idempotency guard demonstrating duplicate-event prevention. */
export class InMemoryIdempotencyGuard implements IdempotencyGuard {
  private readonly completed = new Map<string, unknown>();

  hasCompleted(operationKey: string): boolean {
    return this.completed.has(operationKey);
  }

  getCompletedResult<T>(operationKey: string): T | undefined {
    return this.completed.get(operationKey) as T | undefined;
  }

  markCompleted<T>(operationKey: string, result: T): void {
    this.completed.set(operationKey, result);
  }
}

export class WorkflowWorkerCoordinator {
  readonly lockManager: WorkflowLockManager;
  readonly stateStore: FencedWorkflowStateStore;
  readonly idempotencyGuard: IdempotencyGuard;

  constructor(
    lockManager: WorkflowLockManager,
    stateStore: FencedWorkflowStateStore,
    idempotencyGuard: IdempotencyGuard = new InMemoryIdempotencyGuard(),
  ) {
    this.lockManager = lockManager;
    this.stateStore = stateStore;
    this.idempotencyGuard = idempotencyGuard;
  }

  async executeProtectedOperation<T>(
    options: WorkerExecutionOptions<T>,
  ): Promise<WorkerExecutionOutcome<T>> {
    const operationKey = `${options.workflowId}::${options.operationId}`;

    // 1. Check idempotency guard before attempting lock/execution.
    if (this.idempotencyGuard.hasCompleted(operationKey)) {
      return {
        status: 'skipped_duplicate',
        workflowId: options.workflowId,
        workerId: options.workerId,
        operationId: options.operationId,
        fencingToken: null,
        previousResult: this.idempotencyGuard.getCompletedResult<T>(operationKey),
        allowAutomaticResubmission: false,
        detail: `Operation "${operationKey}" already completed; duplicate execution prevented.`,
      };
    }

    // 2. Acquire exclusive workflow lock.
    const acquireRes = await this.lockManager.acquire(
      options.workflowId,
      options.workerId,
      options.acquireOptions,
    );
    if (!acquireRes.acquired) {
      return {
        status: 'lock_not_acquired',
        workflowId: options.workflowId,
        workerId: options.workerId,
        operationId: options.operationId,
        fencingToken: null,
        allowAutomaticResubmission: false,
        detail: acquireRes.detail,
      };
    }

    let currentLease: LockLease = acquireRes.lease;
    let releaseOutcome: ReleaseLockResult | undefined;

    try {
      // Re-check idempotency after obtaining the lock (double-checked pattern).
      if (this.idempotencyGuard.hasCompleted(operationKey)) {
        return {
          status: 'skipped_duplicate',
          workflowId: options.workflowId,
          workerId: options.workerId,
          operationId: options.operationId,
          fencingToken: currentLease.fencingToken,
          previousResult: this.idempotencyGuard.getCompletedResult<T>(operationKey),
          allowAutomaticResubmission: false,
          detail: `Operation "${operationKey}" completed by prior owner; duplicate execution prevented.`,
        };
      }

      const workOutput = await options.execute({
        lease: currentLease,
        renewLease: async (durationMs?: number) => {
          const renewRes = await this.lockManager.renew(currentLease, {
            leaseDurationMs: durationMs,
          });
          if (renewRes.renewed) {
            currentLease = renewRes.lease;
          }
          return renewRes;
        },
        isLeaseStillValid: () =>
          this.lockManager.store.nowMs() < currentLease.expiresAtMs,
      });

      // 3. Apply protected state update fenced by token at the resource boundary.
      const writeRes = this.stateStore.applyUpdate({
        workflowId: options.workflowId,
        ownerId: options.workerId,
        fencingToken: currentLease.fencingToken,
        operationId: options.operationId,
        stage: options.stage,
        timestampMs: this.lockManager.store.nowMs(),
        payload: workOutput.payload,
        requireActiveLeaseCheck: options.strictActiveLeaseCheck,
      });

      if (!writeRes.accepted) {
        return {
          status: 'stale_fencing_token_rejected',
          workflowId: options.workflowId,
          workerId: options.workerId,
          operationId: options.operationId,
          fencingToken: currentLease.fencingToken,
          allowAutomaticResubmission: false,
          detail: writeRes.detail,
        };
      }

      this.idempotencyGuard.markCompleted(operationKey, workOutput.result);
      return {
        status: 'completed',
        workflowId: options.workflowId,
        workerId: options.workerId,
        operationId: options.operationId,
        fencingToken: currentLease.fencingToken,
        result: workOutput.result,
        state: writeRes.state,
        allowAutomaticResubmission: false,
        detail: `Protected operation "${operationKey}" committed with fencing token ${currentLease.fencingToken}.`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'operation_failed',
        workflowId: options.workflowId,
        workerId: options.workerId,
        operationId: options.operationId,
        fencingToken: currentLease.fencingToken,
        allowAutomaticResubmission: false,
        detail: `Operation failed without automatic transaction resubmission: ${message}`,
      };
    } finally {
      if (options.releaseOnFinish !== false) {
        releaseOutcome = await this.lockManager.release(currentLease, {
          reason: 'coordinator_finally',
        });
      }
      // Ensure callers inspecting release results see it via post-hook mutation only if needed:
      void releaseOutcome;
    }
  }
}