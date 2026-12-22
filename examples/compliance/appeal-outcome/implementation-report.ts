import { ComplianceStore } from './compliance-store';
import { validateConsistency } from './consistency-validator';
import { ImplementationError } from './errors';
import { planRecovery, RecoveryPlan } from './implementation-recovery';
import { ConsistencyResult, DecisionState, ImplementationExecution } from './types';

export interface ImplementationReport {
  generatedAt: string;
  operationId: string;
  appealId: string;
  outcome: ImplementationExecution['outcome'];
  status: ImplementationExecution['status'];
  originalRevision: { revisionId: string; state: DecisionState };
  revisedRevision: { revisionId: string; state: DecisionState } | null;
  transitions: string[];
  updatedRecords: string[];
  unchangedRecords: string[];
  revalidationTasks: string[];
  consistency: ConsistencyResult;
  recovery: RecoveryPlan;
  auditTrail: ImplementationExecution['events'];
}

export function buildImplementationReport(
  store: ComplianceStore,
  operationId: string,
  generatedAt: string,
): ImplementationReport {
  const execution = store.getExecution(operationId);
  if (!execution) throw new ImplementationError('not_found', `Unknown operation ${operationId}.`);
  const revisions = store.listRevisions(execution.decisionId);
  const summary = (id: string | null) => {
    const found = revisions.find((r) => r.revisionId === id);
    return found ? { revisionId: found.revisionId, state: found.state } : null;
  };
  const original = summary(execution.originalRevisionId)!;
  const revised = summary(execution.revisedRevisionId);
  const touched = new Set(execution.steps.map((s) => s.targetId));
  return {
    generatedAt,
    operationId,
    appealId: execution.appealId,
    outcome: execution.outcome,
    status: execution.status,
    originalRevision: original,
    revisedRevision: revised,
    transitions: revised ? [`${original.state} -> ${revised.state}`] : [],
    updatedRecords: execution.steps
      .filter((s) => s.status === 'applied' && s.kind !== 'create_revision')
      .map((s) => `${s.targetId}: ${s.after!.status}`),
    unchangedRecords: store
      .listRecords(execution.decisionId)
      .map((r) => r.recordId)
      .filter((id) => !touched.has(id))
      .sort(),
    revalidationTasks: execution.steps
      .filter((s) => s.status === 'applied' && s.after?.type === 'revalidation_task')
      .map((s) => s.targetId),
    consistency: validateConsistency(store, execution),
    recovery: planRecovery(execution),
    auditTrail: execution.events,
  };
}

export function formatImplementationReport(report: ImplementationReport): string {
  const list = (items: string[]): string[] =>
    items.length ? items.map((i) => `  - ${i}`) : ['  (none)'];
  return [
    `Implementation ${report.operationId} [${report.status}]`,
    `Appeal ${report.appealId}: ${report.outcome}`,
    `Original: ${report.originalRevision.revisionId} (${report.originalRevision.state})`,
    `Revised:  ${report.revisedRevision ? `${report.revisedRevision.revisionId} (${report.revisedRevision.state})` : 'no new revision'}`,
    'Updated records:',
    ...list(report.updatedRecords),
    'Unchanged records:',
    ...list(report.unchangedRecords),
    'Revalidation tasks:',
    ...list(report.revalidationTasks),
    `Consistent: ${report.consistency.consistent ? 'yes' : 'no'}`,
    ...list(report.consistency.issues.map((i) => `${i.code} ${i.targetId}: ${i.explanation}`)),
    'Recovery actions:',
    ...list(report.recovery.actions),
  ].join('\n');
}
