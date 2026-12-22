import { latestRevision } from './decision-state-manager';
import { ComplianceStore } from './compliance-store';
import { ConsistencyIssue, ConsistencyResult, ImplementationExecution } from './types';

export function validateConsistency(
  store: ComplianceStore,
  execution: ImplementationExecution,
): ConsistencyResult {
  const revisions = store.listRevisions(execution.decisionId);
  const records = store.listRecords(execution.decisionId);
  const active = latestRevision(revisions);
  const known = new Set(revisions.map((r) => r.revisionId));
  const issues: ConsistencyIssue[] = [];
  const issue = (code: ConsistencyIssue['code'], targetId: string, explanation: string): void => {
    issues.push({ code, targetId, explanation });
  };

  const parents = new Set<string>();
  for (const r of revisions) {
    const parent = r.previousRevisionId ?? 'root';
    if (parents.has(parent)) {
      issue('conflicting_active_decision', r.revisionId, `Two revisions follow ${parent}.`);
    }
    parents.add(parent);
  }

  for (const step of execution.steps) {
    if (step.status !== 'applied') {
      issue('unapplied_change', step.targetId, `Step ${step.stepId} is ${step.status}.`);
    }
  }

  const revised = !!execution.revisedRevisionId;
  for (const record of records) {
    if (!known.has(record.decisionRevisionId)) {
      issue('unknown_revision_reference', record.recordId, 'References a missing revision.');
      continue;
    }
    if (record.status === 'superseded' || record.status === 'voided') continue;
    const affected =
      !!record.verificationId && execution.affectedVerificationIds.includes(record.verificationId);
    // Unaffected records may legitimately keep pointing at an earlier revision.
    const mustBeActive = revised && (affected || record.type === 'decision_report');
    if (mustBeActive && record.decisionRevisionId !== active.revisionId) {
      // Tasks from an earlier operation keep their own revision.
      if (record.type !== 'revalidation_task') {
        issue(
          'stale_revision_reference',
          record.recordId,
          `Points at ${record.decisionRevisionId}; active is ${active.revisionId}.`,
        );
      }
    }
  }

  for (const verificationId of execution.affectedVerificationIds) {
    const taskId = `${execution.operationId}:revalidate:${verificationId}`;
    const task = records.find((r) => r.recordId === taskId);
    if (!task || task.status === 'voided') {
      issue('missing_revalidation_task', taskId, `No revalidation task for ${verificationId}.`);
    }
  }

  return {
    consistent: issues.length === 0,
    activeRevisionId: active.revisionId,
    issues,
    unresolvedDependencies: records
      .filter((r) => r.type === 'revalidation_task' && r.status === 'open')
      .map((r) => r.recordId)
      .sort(),
  };
}
