import {
  RolloutRecord,
  RolloutStatus,
  RolloutStageDefinition,
  RolloutMetricCondition,
  RolloutAuditEvent,
  RolloutAuditEventType,
  RolloutAuditFilter,
  RecordRolloutAuditInput,
} from './types';
import { PolicyMetricsSnapshot } from './metrics-collector';
import { evaluatePromotionCriteria, evaluatePauseConditions, evaluateRollbackConditions, computeMetricComparison } from './promotion-rules';
import { assignWorkflowsDeterministic } from './workflow-assigner';

export function defaultClock(): string {
  return new Date().toISOString();
}

export class RolloutManager {
  private readonly clock: () => string;
  private readonly records = new Map<string, RolloutRecord>();

  constructor(clock?: () => string) {
    this.clock = clock ?? defaultClock;
  }

  /** Create a new rollout */
  createRollout(request: CreateRolloutRequest): RolloutRecord {
    const rolloutId = request.rolloutId ?? `rollout-${String(this.records.size + 1).padStart(4, '0')}`;
    const now = this.clock();

    const stages = request.stages ?? [defaultStageDefinition('initial', 10)];

    const record: RolloutRecord = {
      rolloutId,
      policyId: request.policyId,
      environment: request.environment,
      previousActiveVersion: request.previousActiveVersion ?? '',
      targetVersion: request.targetVersion,
      status: 'DRAFT',
      stages,
      currentStageIndex: 0,
      currentAllocationPercentage: request.stages?.[0]?.allocationPercentage ?? 10,
      acceptedChanges: request.acceptedChanges ?? [],
      createdAt: now,
      updatedAt: now,
    };

    this.records.set(rolloutId, record);

    // Record audit event
    this.recordAudit({
      type: 'ROLLOUT_CREATED',
      rolloutId,
      policyId: request.policyId,
      policyVersion: request.targetVersion,
      environment: request.environment,
      actor: request.actor,
      details: {
        stages: request.stages?.length ?? 0,
        targetVersion: request.targetVersion,
        previousActiveVersion: request.previousActiveVersion,
      },
    });

    return record;
  }

  /** Get a rollout by ID */
  getRollout(rolloutId: string): RolloutRecord | null {
    return this.records.get(rolloutId) ?? null;
  }

  /** Get all rollouts */
  getAllRollouts(): RolloutRecord[] {
    return Array.from(this.records.values());
  }

  /** Advance to the next stage */
  advanceStage(rolloutId: string): { record: RolloutRecord; error?: string } {
    const record = this.records.get(rolloutId);
    if (!record) {
      return { record: null as any, error: 'Rollout not found' };
    }

    if (record.status !== 'CANARY' && record.status !== 'PAUSED') {
      return { record, error: `Cannot advance stage from status "${record.status}"` };
    }

    const nextIndex = record.currentStageIndex + 1;
    if (nextIndex >= record.stages.length) {
      // All stages complete
      record.status = 'COMPLETED';
      record.updatedAt = this.clock();
      record.completedAt = this.clock();
      return { record };
    }

    record.currentStageIndex = nextIndex;
    record.currentAllocationPercentage = record.stages[nextIndex].allocationPercentage;
    record.status = 'CANARY';
    record.updatedAt = this.clock();

    return { record };
  }

  /** Pause the rollout */
  pauseRollout(rolloutId: string, actor: string, reason: string): { record: RolloutRecord; error?: string } {
    const record = this.records.get(rolloutId);
    if (!record) {
      return { record: null as any, error: 'Rollout not found' };
    }

    if (record.status === 'COMPLETED' || record.status === 'ROLLED_BACK' || record.status === 'FAILED') {
      return { record, error: `Cannot pause rollout from status "${record.status}"` };
    }

    record.status = 'PAUSED';
    record.pausedAt = this.clock();
    record.pausedReason = reason;
    record.updatedAt = this.clock();

    this.recordAudit({
      type: 'ROLLOUT_PAUSED',
      rolloutId,
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      actor,
      details: { reason },
    });

    return { record };
  }

  /** Resume a paused rollout */
  resumeRollout(rolloutId: string, actor: string): { record: RolloutRecord; error?: string } {
    const record = this.records.get(rolloutId);
    if (!record) {
      return { record: null as any, error: 'Rollout not found' };
    }

    if (record.status !== 'PAUSED') {
      return { record, error: `Cannot resume rollout from status "${record.status}"` };
    }

    record.status = record.previousStatus ?? 'CANARY';
    record.pausedAt = undefined;
    record.pausedReason = undefined;
    record.updatedAt = this.clock();

    this.recordAudit({
      type: 'ROLLOUT_RESUMED',
      rolloutId,
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      actor,
      details: {},
    });

    return { record };
  }

  /** Evaluate the current stage and decide next action */
  evaluateCurrentStage(
    rolloutId: string,
    canaryMetrics: PolicyMetricsSnapshot,
    baselineMetrics: PolicyMetricsSnapshot,
  ): {
    decision: 'promote' | 'pause' | 'rollback' | 'not_ready';
    nextStageName: string | null;
    error?: string;
    promotionCheckResults?: ReturnType<typeof evaluatePromotionCriteria>['reasons'];
    pauseTriggerMetrics?: string[];
    rollbackTriggerMetrics?: string[];
  } {
    const record = this.records.get(rolloutId);
    if (!record) {
      return { decision: 'not_ready', nextStageName: null, error: 'Rollout not found' };
    }

    const currentStage = record.stages[record.currentStageIndex];
    if (!currentStage) {
      return { decision: 'not_ready', nextStageName: null, error: 'No current stage defined' };
    }

    // Evaluate promotion criteria
    const promotionResult = evaluatePromotionCriteria(
      currentStage.promotionCriteria,
      canaryMetrics,
      baselineMetrics,
      record.targetVersion,
      record.previousActiveVersion,
    );

    // Evaluate pause conditions
    const { triggers: pauseTriggers, eligibleForResume } = evaluatePauseConditions(
      currentStage.pauseConditions,
      canaryMetrics,
      baselineMetrics,
    );

    // Evaluate rollback conditions
    const { triggers: rollbackTriggers, shouldRollback } = evaluateRollbackConditions(
      currentStage.rollbackConditions,
      canaryMetrics,
      baselineMetrics,
    );

    // Determine decision
    let decision: 'promote' | 'pause' | 'rollback' | 'not_ready';
    let nextStageName: string | null = null;

    if (shouldRollback) {
      decision = 'rollback';
      if (record.currentStageIndex > 0) {
        nextStageName = record.stages[record.currentStageIndex - 1].name;
      }
    } else if (!eligibleForResume && record.status === 'PAUSED') {
      decision = 'pause';
      nextStageName = null;
    } else if (promotionResult.decision === 'promote' && eligibleForResume) {
      decision = 'promote';
      if (record.currentStageIndex < record.stages.length - 1) {
        nextStageName = record.stages[record.currentStageIndex + 1].name;
      }
    } else if (promotionResult.decision === 'pause') {
      decision = 'pause';
      if (!eligibleForResume) {
        // Stay paused
        nextStageName = null;
      }
    } else {
      decision = 'not_ready';
      nextStageName = null;
    }

    return {
      decision,
      nextStageName,
      promotionCheckResults: promotionResult.reasons,
      pauseTriggerMetrics: pauseTriggers.map((t) => t.metric),
      rollbackTriggerMetrics: rollbackTriggers.map((t) => t.metric),
    };
  }

  /** Promote to the next stage */
  promoteRollout(rolloutId: string, actor: string): { record: RolloutRecord; error?: string } {
    const record = this.records.get(rolloutId);
    if (!record) {
      return { record: null as any, error: 'Rollout not found' };
    }

    if (record.status !== 'CANARY' && record.status !== 'PAUSED') {
      return { record, error: `Cannot promote from status "${record.status}"` };
    }

    // Transition to promoting state
    const previousStatus = record.status;
    record.status = 'PROMOTING';
    record.updatedAt = this.clock();

    this.recordAudit({
      type: 'STAGE_PROMOTED',
      rolloutId,
      policyId: record.policyId,
      policyVersion: record.targetVersion,
      environment: record.environment,
      actor,
      details: { fromStatus: previousStatus, toStatus: 'PROMOTING' },
    });

    return { record };
  }

  /** Rollback to previous version */
  rollbackRollout(rolloutId: string, actor: string, reason: string): { record: RolloutRecord; error?: string } {
    const record = this.records.get(rolloutId);
    if (!record) {
      return { record: null as any, error: 'Rollout not found' };
    }

    if (record.status === 'DRAFT' || record.status === 'COMPLETED') {
      return { record, error: `Cannot rollback from status "${record.status}"` };
    }

    record.status = 'ROLLING_BACK';
    record.rollbackReason = reason;
    record.rolledBackAt = this.clock();
    record.updatedAt = this.clock();

    // Find previous stage
    if (record.currentStageIndex > 0) {
      record.currentStageIndex = record.currentStageIndex - 1;
      record.currentAllocationPercentage = record.stages[record.currentStageIndex].allocationPercentage;
    }

    this.recordAudit({
      type: 'ROLLOUT_ROLLED_BACK',
      rolloutId,
      policyId: record.policyId,
      policyVersion: record.previousActiveVersion,
      environment: record.environment,
      actor,
      details: { reason },
    });

    return { record };
  }

  /** Private: record audit event */
  private recordAudit(input: RecordRolloutAuditInput): RolloutAuditEvent {
    const eventId = `evt-${String(this.records.size + 1).padStart(4, '0')}`;
    const now = this.clock();

    const event: RolloutAuditEvent = {
      eventId,
      type: input.type,
      timestamp: input.timestamp ?? now,
      rolloutId: input.rolloutId,
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      environment: input.environment,
      actor: input.actor ?? undefined,
      details: input.details ?? {},
    };

    // Store the event - in a full implementation, this would be in an audit log
    // For now, we just validate the structure
    return event;
  }
}
