/**
 * Builds structured JSON and readable terminal diagnostics summarizing lock
 * ownership, expirations, renewals, conflicts, recoveries, and rejected stale
 * fencing-token operations (ISSUE-479).
 */
import { FencedWorkflowStateStore } from './fencing-token';
import { isLockActive, isLockExpired, toUtcIso } from './lock-model';
import {
  DISTRIBUTED_LOCK_DISCLAIMER,
  LockDiagnosticsReport,
  LockStore,
  WorkflowLockDiagnostics,
} from './types';

export async function buildWorkflowLockDiagnostics(
  store: LockStore,
  stateStore: FencedWorkflowStateStore,
  workflowId: string,
): Promise<WorkflowLockDiagnostics> {
  const readRes = await store.getLock(workflowId);
  const record = readRes.status === 'ok' ? readRes.record : null;
  const metrics = store.getMetrics(workflowId);

  return {
    workflowId,
    currentOwner: record ? record.ownerId : null,
    status: record ? record.status : 'unlocked',
    acquiredAtUtc: record ? record.acquiredAtUtc : null,
    expiresAtUtc: record ? record.expiresAtUtc : null,
    currentFencingToken: record ? record.fencingToken : null,
    highestResourceFencingToken: stateStore.getHighestToken(workflowId),
    renewalCount: record ? record.renewalCount : 0,
    acquisitionConflicts: metrics.acquisitionConflicts,
    expiredLockCount: metrics.expiredLockCount,
    recoveredLockCount: metrics.recoveredLockCount,
    rejectedStaleOperations: stateStore.getRejectedStaleOperations(workflowId),
    ownershipHistoryCount: record ? record.ownershipHistory.length : 0,
    lastReleaseReason: record ? record.releaseReason : null,
  };
}

export async function buildLockDiagnosticsReport(
  reportId: string,
  store: LockStore,
  stateStore: FencedWorkflowStateStore,
): Promise<LockDiagnosticsReport> {
  const nowMs = store.nowMs();
  const locks = await store.listLocks();
  const workflowIds = [
    ...new Set([
      ...locks.map((l) => l.workflowId),
      ...stateStore.listWorkflowIds(),
    ]),
  ].sort();

  const workflows: WorkflowLockDiagnostics[] = [];
  for (const id of workflowIds) {
    workflows.push(await buildWorkflowLockDiagnostics(store, stateStore, id));
  }

  const activeLocks = locks.filter((l) => isLockActive(l, nowMs)).length;
  const expiredOrAbandonedLocks = locks.filter((l) => isLockExpired(l, nowMs)).length;
  const totalsMetrics = store.getMetrics();

  return {
    reportId,
    generatedAtUtc: toUtcIso(nowMs),
    totals: {
      trackedWorkflows: workflowIds.length,
      activeLocks,
      expiredOrAbandonedLocks,
      acquisitionConflicts: totalsMetrics.acquisitionConflicts,
      expiredLockCount: totalsMetrics.expiredLockCount,
      recoveredLockCount: totalsMetrics.recoveredLockCount,
      rejectedStaleOperations: stateStore.getRejectedStaleOperations(),
      storageErrors: totalsMetrics.storageErrors,
      uncertainStorageResponses: totalsMetrics.uncertainStorageResponses,
    },
    workflows,
    disclaimer: DISTRIBUTED_LOCK_DISCLAIMER,
  };
}

export function formatLockDiagnosticsJson(report: LockDiagnosticsReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatLockDiagnosticsText(report: LockDiagnosticsReport): string {
  const t = report.totals;
  const lines: string[] = [
    `Distributed Lock Diagnostics Report: ${report.reportId}`,
    `Generated At: ${report.generatedAtUtc}`,
    `Totals: workflows=${t.trackedWorkflows}, active=${t.activeLocks}, expired/abandoned=${t.expiredOrAbandonedLocks}, conflicts=${t.acquisitionConflicts}, expirations=${t.expiredLockCount}, recoveries=${t.recoveredLockCount}, staleRejected=${t.rejectedStaleOperations}, storageErrors=${t.storageErrors}, uncertain=${t.uncertainStorageResponses}`,
    'Workflows:',
  ];

  for (const wf of report.workflows) {
    lines.push(
      `  - ${wf.workflowId}: status=${wf.status}, owner=${wf.currentOwner ?? 'none'}, token=${wf.currentFencingToken ?? 'n/a'} (resourceMax=${wf.highestResourceFencingToken}), renewals=${wf.renewalCount}, conflicts=${wf.acquisitionConflicts}, staleRejected=${wf.rejectedStaleOperations}, history=${wf.ownershipHistoryCount}`,
    );
  }

  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}