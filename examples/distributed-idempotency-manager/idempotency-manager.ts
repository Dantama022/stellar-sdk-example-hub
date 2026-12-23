/**
 * High-level facade coordinating execution, transaction submission safety,
 * reconciliation, abandoned-record recovery, retention cleanup, and
 * diagnostics over any IdempotencyStore adapter (ISSUE-480).
 */
import { buildIdempotencyDiagnosticsReport } from './diagnostics';
import {
  CoordinatorOptions,
  IdempotentExecutionCoordinator,
  TransactionWorkflowHooks,
} from './execution-coordinator';
import {
  DEFAULT_RETRY_POLICY,
  recoverAbandonedProcessingRecord,
} from './retry-manager';
import { reconcileSubmissionOutcome } from './submission-reconciler';
import {
  IdempotencyDiagnosticsReport,
  IdempotencyExecutionOutcome,
  IdempotencyRecord,
  IdempotencyRequest,
  IdempotencyStore,
  ReconciliationResult,
  RetentionCleanupResult,
  RetryPolicy,
  StellarSubmissionReconciler,
} from './types';

export interface IdempotencyManagerOptions extends CoordinatorOptions {
  reconciler?: StellarSubmissionReconciler;
}

export class DistributedIdempotencyManager {
  readonly store: IdempotencyStore;
  readonly coordinator: IdempotentExecutionCoordinator;
  private readonly retryPolicy: RetryPolicy;
  private readonly reconciler?: StellarSubmissionReconciler;

  constructor(store: IdempotencyStore, options: IdempotencyManagerOptions = {}) {
    this.store = store;
    this.retryPolicy = options.retryPolicy ?? DEFAULT_RETRY_POLICY;
    this.reconciler = options.reconciler;
    this.coordinator = new IdempotentExecutionCoordinator(store, {
      retryPolicy: this.retryPolicy,
      lockManager: options.lockManager,
    });
  }

  execute<T>(
    request: IdempotencyRequest,
    handler: () => Promise<T>,
  ): Promise<IdempotencyExecutionOutcome<T>> {
    return this.coordinator.executeOperation(request, handler);
  }

  executeTransaction<T = unknown>(
    request: IdempotencyRequest,
    hooks: TransactionWorkflowHooks<T>,
  ): Promise<IdempotencyExecutionOutcome<T>> {
    return this.coordinator.executeTransactionWorkflow(request, hooks);
  }

  reconcile(
    idempotencyKey: string,
    actor: string,
    overrideReconciler?: StellarSubmissionReconciler,
  ): Promise<ReconciliationResult> {
    const chosen = overrideReconciler ?? this.reconciler;
    if (!chosen) {
      throw new Error('A StellarSubmissionReconciler is required for reconciliation.');
    }
    return reconcileSubmissionOutcome(
      this.store,
      chosen,
      idempotencyKey,
      actor,
      this.retryPolicy,
    );
  }

  recoverAbandoned(idempotencyKey: string, actor: string) {
    return recoverAbandonedProcessingRecord(
      this.store,
      idempotencyKey,
      actor,
      this.retryPolicy,
    );
  }

  cleanupExpired(nowMs?: number): Promise<RetentionCleanupResult> {
    return this.store.cleanupExpired(nowMs);
  }

  async inspect(idempotencyKey: string): Promise<IdempotencyRecord | null> {
    const res = await this.store.getRecord(idempotencyKey);
    return res.status === 'ok' ? res.record : null;
  }

  diagnostics(reportId: string): Promise<IdempotencyDiagnosticsReport> {
    return buildIdempotencyDiagnosticsReport(reportId, this.store);
  }
}