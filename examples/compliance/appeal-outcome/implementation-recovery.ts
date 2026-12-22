import { Actor, Clock } from '../appeals/types';
import { ComplianceStore, sameRecord } from './compliance-store';
import { latestRevision } from './decision-state-manager';
import { ImplementationError } from './errors';
import {
  DownstreamRecord,
  ImplementationConfig,
  ImplementationExecution,
  ImplementationStep,
} from './types';

export interface RecoveryPlan {
  operationId: string;
  status: ImplementationExecution['status'];
  interrupted: boolean;
  appliedSteps: string[];
  remainingSteps: string[];
  actions: string[];
}

export function planRecovery(execution: ImplementationExecution): RecoveryPlan {
  const interrupted = ['in_progress', 'partial', 'failed'].includes(execution.status);
  const describe = (s: ImplementationStep): string => `${s.kind} ${s.targetId}`;
  const applied = execution.steps.filter((s) => s.status === 'applied');
  const remaining = execution.steps.filter((s) => s.status !== 'applied');
  return {
    operationId: execution.operationId,
    status: execution.status,
    interrupted,
    appliedSteps: applied.map(describe),
    remainingSteps: interrupted ? remaining.map(describe) : [],
    actions: interrupted
      ? [
          'Resume: repeat the same implementation request.',
          'Or compensate: requires a recovery role and a reason.',
        ]
      : [],
  };
}

/**
 * Undoes the applied steps of an interrupted operation without deleting anything:
 * revisions are countered by a new revision and created records are voided.
 * A record changed by someone else since it was written is left alone and reported.
 */
export function compensate(
  store: ComplianceStore,
  config: ImplementationConfig,
  operationId: string,
  actor: Actor,
  reason: string,
  clock: Clock = () => new Date().toISOString(),
): ImplementationExecution {
  if (!actor.roles.some((r) => config.recoveryRoles.includes(r))) {
    throw new ImplementationError('unauthorized', `${actor.actorId} may not compensate.`);
  }
  const execution = store.getExecution(operationId);
  if (!execution) throw new ImplementationError('not_found', `Unknown operation ${operationId}.`);
  if (!planRecovery(execution).interrupted || !reason.trim()) {
    throw new ImplementationError(
      'invalid_transition',
      'Only an interrupted operation can be compensated, with a reason.',
    );
  }

  const log = (message: string): void => {
    execution.events.push({ at: clock(), actorId: actor.actorId, message });
  };
  log(`Compensation authorized: ${reason}`);
  const current = (id: string): DownstreamRecord | undefined =>
    store.listRecords(execution.decisionId).find((r) => r.recordId === id);

  // A step that failed may still have reached the store, so it is checked too.
  for (const step of [...execution.steps].reverse()) {
    if (step.status !== 'applied' && step.status !== 'failed') continue;
    if (step.revision) {
      const revisions = store.listRevisions(execution.decisionId);
      if (!revisions.some((r) => r.revisionId === step.revision!.revisionId)) continue;
      const latest = latestRevision(revisions);
      // Written by an earlier compensation attempt that did not finish.
      const marker = `Compensation of ${operationId}:`;
      if (revisions.some((r) => r.reason.startsWith(marker))) {
        step.status = 'compensated';
        continue;
      }
      if (latest.revisionId !== step.revision.revisionId) {
        step.status = 'compensation_skipped';
        log(`Skipped ${step.targetId}: a later revision exists.`);
        continue;
      }
      const previous = revisions.find((r) => r.revisionId === step.revision!.previousRevisionId)!;
      store.appendRevision({
        ...previous,
        revisionId: `${execution.decisionId}:r${latest.number + 1}`,
        number: latest.number + 1,
        previousRevisionId: latest.revisionId,
        appealId: execution.appealId,
        reason: `Compensation of ${operationId}: ${reason}`,
        createdAt: clock(),
        createdBy: actor.actorId,
      });
    } else {
      const now = current(step.targetId);
      if (!now) continue;
      const restored = step.before ?? { ...step.after!, status: 'voided' as const };
      if (!sameRecord(now, restored)) {
        if (!sameRecord(now, step.after)) {
          if (step.status === 'applied') {
            step.status = 'compensation_skipped';
            log(`Skipped ${step.targetId}: changed since it was written.`);
          }
          continue;
        }
        store.putRecord(restored);
      }
    }
    step.status = 'compensated';
    log(`Compensated ${step.targetId}.`);
  }
  execution.status = 'compensated';
  store.saveExecution(execution);
  return execution;
}
