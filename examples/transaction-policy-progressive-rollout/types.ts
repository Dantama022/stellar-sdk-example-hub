import { PolicyEvaluationReport, PolicyOutcome, TransactionPolicy } from '../transaction-policy-engine/types';
import {
  PolicyChangeAcknowledgement,
  PolicyVersionComparisonReport,
  RegressionFixture,
} from '../transaction-policy-regression-testing';

export type RolloutEnvironment = 'development' | 'staging' | 'production';

export type RolloutStatus =
  | 'DRAFT'
  | 'VALIDATING'
  | 'CANARY'
  | 'PAUSED'
  | 'PROMOTING'
  | 'COMPLETED'
  | 'ROLLING_BACK'
  | 'ROLLED_BACK'
  | 'FAILED';

export type RolloutMetricName =
  | 'approvalRate'
  | 'rejectionRate'
  | 'manualReviewRate'
  | 'indeterminateRate'
  | 'evaluationFailureRate'
  | 'averageLatencyMs'
  | 'p95LatencyMs';

export type RolloutConditionOperator = 'gt' | 'gte' | 'lt' | 'lte';

export interface RolloutMetricCondition {
  id: string;
  metric: RolloutMetricName;
  operator: RolloutConditionOperator;
  threshold: number;
  description?: string;
}

export interface RolloutMetricThreshold {
  metric: RolloutMetricName;
  min?: number;
  max?: number;
  description?: string;
}

export interface RolloutPromotionCriteria {
  /** Minimum observations required for the canary policy in the window. */
  minimumSampleSize: number;
  /** Minimum observations required for the active baseline in the same window. */
  baselineMinimumSampleSize: number;
  /** Observation window length in milliseconds, ending at evaluation time. */
  observationWindowMs: number;
  thresholds: RolloutMetricThreshold[];
  /**
   * Metrics that must be present and finite before promotion can be considered.
   * Defaults to every metric referenced by thresholds.
   */
  requiredMetrics?: RolloutMetricName[];
  requireBaselineComparison: boolean;
  maximumApprovalRateIncrease?: number;
  maximumRejectionRateIncrease?: number;
  maximumManualReviewRateIncrease?: number;
  maximumLatencyIncreaseMs?: number;
  requireVersionComparison: boolean;
  /** Maximum unacknowledged differences allowed (defaults to 0). */
  maximumUnexpectedVersionDifferences?: number;
}

export interface RolloutStageDefinition {
  name: string;
  allocationPercentage: number;
  promotionCriteria: RolloutPromotionCriteria;
  pauseConditions: RolloutMetricCondition[];
  rollbackConditions: RolloutMetricCondition[];
  /** When true, evaluateStage automatically advances once criteria are met. */
  autoPromote: boolean;
  /** When true, authorized operators may promote using promoteRollout(). */
  allowManualPromotion: boolean;
}

export interface CreateRolloutRequest {
  rolloutId?: string;
  policyId: string;
  environment: RolloutEnvironment;
  targetVersion: string;
  previousActiveVersion?: string;
  stages: RolloutStageDefinition[];
  actor: string;
  acceptedChanges?: PolicyChangeAcknowledgement[];
}

export interface RolloutRecord {
  rolloutId: string;
  policyId: string;
  environment: RolloutEnvironment;
  previousActiveVersion: string;
  targetVersion: string;
  status: RolloutStatus;
  stages: RolloutStageDefinition[];
  currentStageIndex: number;
  currentAllocationPercentage: number;
  acceptedChanges: PolicyChangeAcknowledgement[];
  createdAt: string;
  updatedAt: string;
  validatedAt?: string;
  startedAt?: string;
  stageStartedAt?: string;
  pausedAt?: string;
  pausedReason?: string;
  completedAt?: string;
  rolledBackAt?: string;
  rollbackReason?: string;
  failedAt?: string;
  failureReason?: string;
}

export interface RolloutObservationWindow {
  start: string;
  end: string;
}

export interface PolicyEvaluationObservation {
  workflowId: string;
  policyId: string;
  policyVersion: string;
  outcome: PolicyOutcome | 'indeterminate';
  evaluationFailed: boolean;
  latencyMs: number;
  timestamp: string;
}

export interface PolicyMetricsSnapshot {
  policyId: string;
  policyVersion: string;
  windowStart: string | null;
  windowEnd: string | null;
  sampleSize: number;
  approvedCount: number;
  rejectedCount: number;
  manualReviewCount: number;
  indeterminateCount: number;
  evaluationFailureCount: number;
  approvalRate: number | null;
  rejectionRate: number | null;
  manualReviewRate: number | null;
  indeterminateRate: number | null;
  evaluationFailureRate: number | null;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface WorkflowAssignmentRequest {
  policyId: string;
  baselineVersion: string;
  targetVersion: string;
  allocationPercentage: number;
  workflowIds: string[];
  excludedWorkflowIds?: string[];
}

export interface WorkflowAssignment {
  workflowId: string;
  policyId: string;
  policyVersion: string;
  assignedTo: 'baseline' | 'canary';
  bucket: number;
  allocationPercentage: number;
  excluded: boolean;
  reason: string;
}

export interface WorkflowAssignmentResult {
  policyId: string;
  baselineVersion: string;
  targetVersion: string;
  allocationPercentage: number;
  assignments: WorkflowAssignment[];
  canaryWorkflowIds: string[];
  baselineWorkflowIds: string[];
  excludedWorkflowIds: string[];
}

export interface WorkflowEvaluationResult {
  assignment: WorkflowAssignment;
  policyVersion: string;
  report: PolicyEvaluationReport;
  observation: PolicyEvaluationObservation;
}

export interface RolloutConditionEvaluation {
  id: string;
  metric: RolloutMetricName;
  operator: RolloutConditionOperator;
  threshold: number;
  actual: number | null;
  matched: boolean;
  description: string;
}

export interface RolloutThresholdEvaluation {
  metric: RolloutMetricName;
  min: number | null;
  max: number | null;
  actual: number | null;
  satisfied: boolean;
  reason: string;
}

export type RolloutStageDecision =
  | 'promote'
  | 'manual_promotion_required'
  | 'pause'
  | 'rollback'
  | 'not_ready';

export interface RolloutMetricComparison {
  policyId: string;
  baselineVersion: string;
  canaryVersion: string;
  windowStart: string | null;
  windowEnd: string | null;
  comparable: boolean;
  baselineSufficientSample: boolean;
  canarySufficientSample: boolean;
  deltas: {
    approvalRate: number | null;
    rejectionRate: number | null;
    manualReviewRate: number | null;
    indeterminateRate: number | null;
    evaluationFailureRate: number | null;
    averageLatencyMs: number | null;
    p95LatencyMs: number | null;
  };
  reasons: string[];
}

export interface RolloutVersionComparison {
  report: PolicyVersionComparisonReport | null;
  compatible: boolean;
  unexpectedDifferences: number;
  acknowledgedDifferences: number;
  reasons: string[];
}

export interface RolloutStageEvaluation {
  decision: RolloutStageDecision;
  eligibleForPromotion: boolean;
  canarySufficientSample: boolean;
  baselineSufficientSample: boolean;
  missingMetrics: RolloutMetricName[];
  promotionChecks: RolloutThresholdEvaluation[];
  pauseTriggers: RolloutConditionEvaluation[];
  rollbackTriggers: RolloutConditionEvaluation[];
  reasons: string[];
}

export interface RolloutEvaluationResult {
  rollout: RolloutRecord;
  evaluatedAt: string;
  window: RolloutObservationWindow;
  canaryMetrics: PolicyMetricsSnapshot;
  baselineMetrics: PolicyMetricsSnapshot;
  metricComparison: RolloutMetricComparison;
  versionComparison: RolloutVersionComparison | null;
  stageEvaluation: RolloutStageEvaluation;
  nextStageName: string | null;
}

export interface EvaluateWorkflowOptions {
  excluded?: boolean;
  latencyMs?: number;
  evaluatedAt?: string;
}

export interface EvaluateStageOptions {
  evaluatedAt?: string;
  simulateCompletionFailure?: boolean;
}

export interface ReviewPausedRolloutRequest {
  actor: string;
  decision: 'resume' | 'promote' | 'rollback';
  reason: string;
}

export interface RolloutPolicyRecord {
  policyId: string;
  version: string;
  policy: TransactionPolicy;
}

export interface RolloutCoordinatorOptions {
  registry: {
    getPolicy(policyId: string, version: string): RolloutPolicyRecord;
    tryGetPolicy(policyId: string, version: string): RolloutPolicyRecord | null;
  };
  store: {
    getActive(
      environment: RolloutEnvironment,
      policyId: string,
    ):
      | {
          environment: RolloutEnvironment;
          policyId: string;
          version: string;
          fingerprint: string;
          deploymentId: string;
          activatedAt: string;
          previousVersion: string | null;
        }
      | null;
    activate(
      next: {
        environment: RolloutEnvironment;
        policyId: string;
        version: string;
        fingerprint: string;
        deploymentId: string;
        activatedAt: string;
        previousVersion: string | null;
      },
      options?: { simulateFailure?: boolean },
    ): {
      environment: RolloutEnvironment;
      policyId: string;
      version: string;
      fingerprint: string;
      deploymentId: string;
      activatedAt: string;
      previousVersion: string | null;
    };
    restore(
      previous: {
        environment: RolloutEnvironment;
        policyId: string;
        version: string;
        fingerprint: string;
        deploymentId: string;
        activatedAt: string;
        previousVersion: string | null;
      } | null,
      environment: RolloutEnvironment,
      policyId: string,
    ): unknown;
    verifyActive(
      environment: RolloutEnvironment,
      policyId: string,
      version: string,
      deploymentId?: string,
    ): boolean;
  };
  audit?: RolloutAuditLogLike;
  collector?: unknown;
  assigner?: unknown;
  clock?: () => string;
  authorizedOperators: string[];
  fixtures?: RegressionFixture[];
}

export interface RolloutAuditLogLike {
  record(input: RecordRolloutAuditInput): RolloutAuditEvent;
  getEvents(filter?: RolloutAuditFilter): RolloutAuditEvent[];
}

export type RolloutAuditEventType =
  | 'ROLLOUT_CREATED'
  | 'VALIDATION_STARTED'
  | 'VALIDATION_COMPLETED'
  | 'ROLLOUT_STARTED'
  | 'STAGE_STARTED'
  | 'ALLOCATION_CHANGED'
  | 'METRIC_SNAPSHOT'
  | 'PROMOTION_EVALUATED'
  | 'STAGE_PROMOTED'
  | 'ROLLOUT_PAUSED'
  | 'ROLLOUT_RESUMED'
  | 'ROLLOUT_COMPLETED'
  | 'ROLLOUT_FAILED'
  | 'ROLLBACK_STARTED'
  | 'ROLLBACK_COMPLETED'
  | 'ROLLOUT_ROLLED_BACK'
  | 'ROLLOUT_RECOVERED'
  | 'OPERATOR_ACTION';

export interface RecordRolloutAuditInput {
  type: RolloutAuditEventType;
  rolloutId: string;
  policyId: string;
  policyVersion: string;
  environment: RolloutEnvironment;
  actor?: string;
  details?: Record<string, unknown>;
  timestamp?: string;
}

export interface RolloutAuditFilter {
  rolloutId?: string;
  policyId?: string;
  environment?: RolloutEnvironment;
  type?: RolloutAuditEventType;
}

export interface RolloutAuditEvent {
  eventId: string;
  type: RolloutAuditEventType;
  timestamp: string;
  rolloutId: string;
  policyId: string;
  policyVersion: string;
  environment: RolloutEnvironment;
  actor?: string;
  details: Record<string, unknown>;
}
