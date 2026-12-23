/**
 * Generates structured JSON and readable terminal idempotency diagnostics
 * reports summarizing duplicate prevention, key conflicts, unknown outcomes,
 * recovery attempts, manual-review cases, and retention metrics (ISSUE-480).
 */
import { toUtcIso } from './idempotency-record';
import {
  IDEMPOTENCY_DISCLAIMER,
  IdempotencyDiagnosticsReport,
  IdempotencyStatus,
  IdempotencyStore,
} from './types';

export async function buildIdempotencyDiagnosticsReport(
  reportId: string,
  store: IdempotencyStore,
): Promise<IdempotencyDiagnosticsReport> {
  const nowMs = store.nowMs();
  const records = await store.listRecords();
  const storeMetrics = store.getMetrics();

  const statusCounts: Record<IdempotencyStatus, number> = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    outcome_unknown: 0,
    manual_review_required: 0,
  };

  for (const r of records) {
    statusCounts[r.status] += 1;
  }

  return {
    reportId,
    generatedAtUtc: toUtcIso(nowMs),
    metrics: {
      totalRecords: records.length,
      duplicateRequestsDetected: storeMetrics.duplicateRequestsDetected,
      duplicateExecutionsPrevented: storeMetrics.duplicateExecutionsPrevented,
      completedOperationReuses: storeMetrics.completedOperationReuses,
      conflictingKeyReuseAttempts: storeMetrics.conflictingKeyReuseAttempts,
      processingConflicts: storeMetrics.processingConflicts,
      unknownTransactionOutcomes: statusCounts.outcome_unknown,
      recoveryAttempts: storeMetrics.recoveryAttempts,
      manualReviewCases: statusCounts.manual_review_required,
      expiredRecordsDeleted: storeMetrics.expiredRecordsDeleted,
      unresolvedProtectedFromExpiry: storeMetrics.unresolvedProtectedFromExpiry,
      storageErrors: storeMetrics.storageErrors,
      uncertainStorageResponses: storeMetrics.uncertainStorageResponses,
    },
    statusCounts,
    records: records.map((r) => ({
      idempotencyKey: r.idempotencyKey,
      workflowId: r.workflowId,
      operationId: r.operationId,
      scope: r.scope,
      status: r.status,
      attemptCount: r.attemptCount,
      submissionState: r.submission.state,
      txHash: r.submission.txHash,
      expiresAtUtc: r.expiresAtUtc,
      recoveryEntryCount: r.recoveryHistory.length,
    })),
    disclaimer: IDEMPOTENCY_DISCLAIMER,
  };
}

export function formatIdempotencyDiagnosticsJson(
  report: IdempotencyDiagnosticsReport,
): string {
  return JSON.stringify(report, null, 2);
}

export function formatIdempotencyDiagnosticsText(
  report: IdempotencyDiagnosticsReport,
): string {
  const m = report.metrics;
  const lines: string[] = [
    `Distributed Idempotency Report: ${report.reportId}`,
    `Generated At: ${report.generatedAtUtc}`,
    `Metrics: total=${m.totalRecords}, duplicatesDetected=${m.duplicateRequestsDetected}, prevented=${m.duplicateExecutionsPrevented}, reuses=${m.completedOperationReuses}, keyConflicts=${m.conflictingKeyReuseAttempts}, procConflicts=${m.processingConflicts}, unknownOutcomes=${m.unknownTransactionOutcomes}, recoveries=${m.recoveryAttempts}, manualReview=${m.manualReviewCases}, expiredDeleted=${m.expiredRecordsDeleted}, protectedFromExpiry=${m.unresolvedProtectedFromExpiry}`,
    'Records:',
  ];

  for (const r of report.records) {
    lines.push(
      `  - ${r.idempotencyKey} [${r.scope}/${r.status}] attempts=${r.attemptCount}, submission=${r.submissionState}, txHash=${r.txHash ?? 'none'}, recoveries=${r.recoveryEntryCount}`,
    );
  }

  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}