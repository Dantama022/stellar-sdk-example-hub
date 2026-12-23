import {
  RolloutAuditEventType,
  RolloutAuditFilter,
  RecordRolloutAuditInput,
} from './types';

export class RolloutAuditLog {
  private readonly events: RolloutAuditEvent[] = [];
  private sequence = 0;
  private readonly clock: () => string;

  constructor(clock?: () => string) {
    this.clock = clock ?? (() => new Date().toISOString());
  }

  /** Record an audit event */
  record(input: RecordRolloutAuditInput): RolloutAuditEvent {
    this.sequence += 1;
    const event: RolloutAuditEvent = {
      eventId: `evt-${String(this.sequence).padStart(4, '0')}`,
      type: input.type,
      timestamp: input.timestamp ?? this.clock(),
      rolloutId: input.rolloutId,
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      environment: input.environment,
      actor: input.actor ?? undefined,
      details: input.details ?? {},
    };
    const frozen = Object.freeze({ ...event });
    this.events.push(frozen);
    return { ...event };
  }

  /** Get events filtered by criteria */
  getEvents(filter: RolloutAuditFilter = {}): RolloutAuditEvent[] {
    return this.events.filter((event) => {
      if (filter.rolloutId && event.rolloutId !== filter.rolloutId) return false;
      if (filter.policyId && event.policyId !== filter.policyId) return false;
      if (filter.environment && event.environment !== filter.environment) return false;
      if (filter.type && event.type !== filter.type) return false;
      return true;
    });
  }

  /** Get events for a specific rollout */
  getEventsForRollout(rolloutId: string): RolloutAuditEvent[] {
    return this.getEvents({ rolloutId });
  }

  /** Get event types present in the log */
  getEventTypes(): Set<RolloutAuditEventType> {
    return new Set(this.events.map((event) => event.type));
  }

  /** Get all events */
  getAllEvents(): RolloutAuditEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  /** Check if an event type exists */
  hasEventType(type: RolloutAuditEventType): boolean {
    return this.events.some((event) => event.type === type);
  }

  /** Count events by type */
  countByType(): Record<RolloutAuditEventType, number> {
    const counts: Record<RolloutAuditEventType, number> = {} as any;
    for (const event of this.events) {
      counts[event.type] = (counts[event.type] ?? 0) + 1;
    }
    return counts;
  }

  /** Serialize to JSON */
  toJSON(): string {
    return JSON.stringify(this.events.map((event) => ({ ...event })), null, 2);
  }
}

export interface RolloutDemoScenario {
  rolloutId: string;
  policyId: string;
  environment: string;
  initialAllocation: number;
  stages: Array<{
    name: string;
    allocationPercentage: number;
    status: RolloutStatus;
  }>;
  canaryWorkflowIds: string[];
  baselineWorkflowIds: string[];
  finalActiveVersion: string | null;
  demoConsole: string;
}

export function runRolloutDemo(): RolloutDemoScenario {
  const manager = new (require('./rollout-manager').RolloutManager)();
  const clock = () => '2026-02-01T00:00:00.000Z';

  // Create a rollout with staged allocation
  const rollout = manager.createRollout({
    rolloutId: 'rollout-demo-001',
    policyId: 'treasury-payments',
    environment: 'production',
    targetVersion: '2.0.0',
    previousActiveVersion: '1.0.0',
    actor: 'prod-deployer',
    stages: [
      defaultStageDefinition('initial-canary', 10),
      defaultStageDefinition('limited-rollout', 25),
      defaultStageDefinition('expanded-rollout', 50),
      defaultStageDefinition('full-activation', 100),
    ],
  });

  // Simulate deterministic workflow assignment
  const workflowIds = [
    'wf-001', 'wf-002', 'wf-003', 'wf-004', 'wf-005',
    'wf-006', 'wf-007', 'wf-008', 'wf-009', 'wf-010',
  ];

  const allocationResult = assignWorkflowsDeterministic({
    policyId: 'treasury-payments',
    baselineVersion: '1.0.0',
    targetVersion: '2.0.0',
    allocationPercentage: 10,
    workflowIds,
  });

  const canaryIds = allocationResult.canaryWorkflowIds;
  const baselineIds = allocationResult.baselineWorkflowIds;

  // Evaluate the current stage
  const evaluation = manager.evaluateCurrentStage(
    rollout.rolloutId,
    {
      policyId: rollout.policyId,
      policyVersion: rollout.targetVersion,
      sampleSize: allocationResult.assignments.length,
      approvedCount: Math.floor(allocationResult.assignments.length * 0.8),
      rejectedCount: Math.floor(allocationResult.assignments.length * 0.15),
      manualReviewCount: Math.floor(allocationResult.assignments.length * 0.03),
      indeterminateCount: Math.floor(allocationResult.assignments.length * 0.02),
      evaluationFailureCount: 0,
      approvalRate: 0.8,
      rejectionRate: 0.15,
      manualReviewRate: 0.03,
      indeterminateRate: 0.02,
      evaluationFailureRate: 0,
      averageLatencyMs: 120,
      p95LatencyMs: 250,
    },
    {
      policyId: rollout.policyId,
      policyVersion: rollout.previousActiveVersion,
      sampleSize: 100,
      approvedCount: 80,
      rejectedCount: 15,
      manualReviewCount: 3,
      indeterminateCount: 2,
      evaluationFailureCount: 0,
      approvalRate: 0.8,
      rejectionRate: 0.15,
      manualReviewRate: 0.03,
      indeterminateRate: 0.02,
      evaluationFailureRate: 0,
      averageLatencyMs: 100,
      p95LatencyMs: 200,
    },
  );

  // Simulate some stage advancement
  manager.advanceStage(rollout.rolloutId);

  // Generate demo console output
  const stageStatuses = rollout.stages.map((stage) => ({
    name: stage.name,
    allocationPercentage: stage.allocationPercentage,
    status: rollout.stages[rollout.currentStageIndex]?.name === stage.name
      ? 'ACTIVE'
      : 'inactive',
  }));

  return {
    rolloutId: rollout.rolloutId,
    policyId: rollout.policyId,
    environment: rollout.environment,
    initialAllocation: rollout.currentAllocationPercentage,
    stages: stageStatuses,
    canaryWorkflowIds,
    baselineWorkflowIds,
    finalActiveVersion: evaluation.nextStageName ?? null,
    demoConsole: `=== Progressive Rollout Demonstration ===
Rollout ID: ${rollout.rolloutId}
Policy: ${rollout.policyId} v${rollout.targetVersion}
Environment: ${rollout.environment}
Current Allocation: ${rollout.currentAllocationPercentage}%

Current Stage: ${rollout.stages[rollout.currentStageIndex]?.name}
Allocation: ${rollout.currentAllocationPercentage}%

Workflow Assignment (10% canary):
  Canary workflows: ${canaryIds.join(', ')}
  Baseline workflows: ${baselineIds.join(', ')}
  Excluded: ${allocationResult.excludedWorkflowIds.join(', ') || 'none'}

Stage Evaluation: ${evaluation.decision}
${evaluation.nextStageName ? `Next stage: ${evaluation.nextStageName}` : 'Not ready to advance'}

${evaluation.stageEvaluation.reasons.length > 0 ? 'Reasons: ' + evaluation.stageEvaluation.reasons.join(', ') : ''}

Audit events recorded: ${manager.getAllEvents().length}
`,
  };
}

export function formatRolloutDemoConsole(scenario: RolloutDemoScenario): string {
  return scenario.demoConsole;
}

if (require.main === module) {
  const scenario = runRolloutDemo();
  console.log(formatRolloutDemoConsole(scenario));
}
