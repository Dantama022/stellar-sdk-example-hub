/**
 * Types for workflow SLA monitoring (ISSUE-473).
 *
 * SLAs here are APPLICATION-LEVEL operational targets about wall-clock time
 * between a stage's start and completion. They are not Stellar network
 * guarantees. All times are epoch milliseconds (UTC).
 */

export const SLA_STAGES = [
  'preparation',
  'validation',
  'simulation',
  'approval',
  'signing',
  'submission',
  'confirmation',
] as const;
export type SlaStage = (typeof SLA_STAGES)[number];

export interface StageSla {
  /** Maximum wall-clock duration, ms. A stage breaches only when strictly longer. */
  maxDurationMs: number;
  /** Fraction of maxDurationMs at which a pending stage becomes "approaching_deadline". Default 0.8. */
  warnAtRatio?: number;
}

export interface SlaPolicy {
  policyId: string;
  /** Positive integer. A changed policy must be registered under a new version. */
  version: number;
  workflowType: string;
  enabled: boolean;
  /** "wall_clock": elapsed real time, including waiting for humans or retries. */
  measure: 'wall_clock';
  stages: Partial<Record<SlaStage, StageSla>>;
}

export interface MonitoredStage {
  stage: SlaStage;
  startedAt?: number | string;
  completedAt?: number | string;
  errorClass?: string;
}

export interface MonitoredWorkflow {
  workflowId: string;
  workflowType: string;
  stages: MonitoredStage[];
}

export type SlaOutcome =
  | 'within_sla'
  | 'approaching_deadline'
  | 'breached'
  | 'completed_within_sla'
  | 'completed_after_sla'
  | 'not_evaluable';

export type Severity = 'minor' | 'major' | 'critical';

export interface StageEvaluation {
  workflowId: string;
  workflowType: string;
  stage: SlaStage;
  policyId: string;
  policyVersion: number;
  outcome: SlaOutcome;
  expectedMs: number;
  /** Elapsed so far (pending) or final duration (completed). Absent when not evaluable. */
  actualMs?: number;
  remainingMs?: number;
  severity?: Severity;
  completed: boolean;
  errorClass?: string;
  reason?: string;
  evaluatedAt: number;
}

export interface BreachRecord {
  breachKey: string;
  workflowId: string;
  workflowType: string;
  policyId: string;
  policyVersion: number;
  stage: SlaStage;
  expectedMs: number;
  actualMs: number;
  severity: Severity;
  detectedAt: number;
  completionStatus: 'pending' | 'completed';
  errorClass?: string;
}
