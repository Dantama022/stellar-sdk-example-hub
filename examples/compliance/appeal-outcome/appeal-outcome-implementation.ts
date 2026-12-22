import { Actor, Clock, ReviewDecision } from '../appeals/types';
import { ComplianceStore, sameRecord } from './compliance-store';
import { originalRevision, latestRevision, planRevision } from './decision-state-manager';
import { planSynchronization } from './dependency-synchronizer';
import { ImplementationError } from './errors';
import { operationId } from './outcome-idempotency';
import { validateOutcome } from './outcome-validator';
import {
  AppealSource,
  ImplementationConfig,
  ImplementationExecution,
  ImplementationRequest,
  ImplementationStep,
} from './types';

export interface ImplementationResult {
  execution: ImplementationExecution;
  /** True when this outcome had already been applied and nothing was written. */
  duplicate: boolean;
}

export class AppealOutcomeImplementer {
  constructor(
    private readonly source: AppealSource,
    private readonly store: ComplianceStore,
    private readonly config: ImplementationConfig,
    private readonly clock: Clock = () => new Date().toISOString(),
  ) {}

  /** Records the original decision as revision 0. Safe to repeat. */
  register(decision: ReviewDecision): void {
    this.store.appendRevision(originalRevision(decision));
  }

  /** Applies a finalized outcome. Calling again resumes an interrupted operation. */
  implement(request: ImplementationRequest): ImplementationResult {
    const validated = validateOutcome(request, this.source, this.config);
    const id = operationId(validated.appeal);
    let execution = this.store.getExecution(id);

    if (execution?.status === 'completed') return { execution, duplicate: true };
    if (execution?.status === 'compensated') {
      throw new ImplementationError(
        'revision_conflict',
        `Operation ${id} was compensated and needs manual handling.`,
      );
    }

    if (!execution) {
      execution = this.plan(request, id, validated);
    } else {
      this.log(execution, request.actor.actorId, 'Resuming interrupted operation.');
      execution.status = 'in_progress';
    }
    this.store.saveExecution(execution);
    this.apply(execution, request.actor);
    return { execution: structuredClone(execution), duplicate: false };
  }

  private plan(
    request: ImplementationRequest,
    id: string,
    validated: ReturnType<typeof validateOutcome>,
  ): ImplementationExecution {
    const { appeal, outcome } = validated;
    const revisions = this.store.listRevisions(request.decisionId);
    if (revisions.length === 0) {
      throw new ImplementationError(
        'not_found',
        `Decision ${request.decisionId} is not registered.`,
      );
    }
    const current = latestRevision(revisions);
    if (current.revisionId !== request.expectedRevisionId) {
      throw new ImplementationError(
        'revision_conflict',
        `Expected ${request.expectedRevisionId}, but ${current.revisionId} is active.`,
      );
    }
    const unfinished = this.store
      .listExecutions(request.decisionId)
      .find((e) => ['in_progress', 'partial', 'failed'].includes(e.status));
    if (unfinished) {
      throw new ImplementationError(
        'revision_conflict',
        `Operation ${unfinished.operationId} on this decision must be recovered first.`,
      );
    }

    const now = this.clock();
    const revision = planRevision(current, validated, this.config, request.actor.actorId, now);
    const affected =
      outcome === 'upheld' ? [] : [...appeal.impact!.verificationIdsToRevalidate].sort();
    const final = appeal.reconsiderations[appeal.reconsiderations.length - 1];
    return {
      operationId: id,
      appealId: appeal.appealId,
      decisionId: appeal.decisionId,
      outcome,
      status: 'in_progress',
      originalRevisionId: current.revisionId,
      revisedRevisionId: revision?.revisionId ?? null,
      affectedVerificationIds: affected,
      requestedBy: request.actor.actorId,
      steps: planSynchronization({
        operationId: id,
        revision,
        records: this.store.listRecords(request.decisionId),
        affectedVerificationIds: affected,
        citedEvidenceIds: final.evidence.map((e) => e.evidenceId),
      }),
      events: [{ at: now, actorId: request.actor.actorId, message: `Planned ${outcome}.` }],
    };
  }

  /** Each step is idempotent, so a crash between a write and its bookkeeping is safe. */
  private apply(execution: ImplementationExecution, actor: Actor): void {
    for (const step of execution.steps.filter((s) => s.status !== 'applied')) {
      try {
        this.write(step);
      } catch (error) {
        step.status = 'failed';
        execution.status = execution.steps.some((s) => s.status === 'applied')
          ? 'partial'
          : 'failed';
        // Only the error class is kept: messages from external systems may hold sensitive data.
        const kind = error instanceof Error ? error.name : 'Error';
        this.log(execution, actor.actorId, `Step ${step.stepId} failed (${kind}).`);
        this.store.saveExecution(execution);
        return;
      }
      step.status = 'applied';
      step.appliedAt = this.clock();
      this.log(execution, actor.actorId, `Applied ${step.kind} ${step.targetId}.`);
      this.store.saveExecution(execution);
    }
    execution.status = 'completed';
    this.log(execution, actor.actorId, 'Implementation completed.');
    this.store.saveExecution(execution);
  }

  private write(step: ImplementationStep): void {
    if (step.revision) {
      this.store.appendRevision(step.revision);
      return;
    }
    const after = step.after!;
    const current = this.store
      .listRecords(after.decisionId)
      .find((r) => r.recordId === after.recordId);
    // Never overwrite a record that changed after the operation was planned.
    if (current && !sameRecord(current, after) && !sameRecord(current, step.before)) {
      const conflict = new Error(`Record ${after.recordId} changed since planning.`);
      conflict.name = 'ConcurrentRecordChange';
      throw conflict;
    }
    this.store.putRecord(after);
  }

  private log(execution: ImplementationExecution, actorId: string, message: string): void {
    execution.events.push({ at: this.clock(), actorId, message });
  }
}
