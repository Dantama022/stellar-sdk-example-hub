import {
  RolloutRecord,
  RolloutStatus,
  RolloutEvaluationResult,
  EvaluateStageOptions,
  ReviewPausedRolloutRequest,
  CreateRolloutRequest,
  RolloutStageDecision,
} from './types';
import { PolicyMetricsSnapshot } from './metrics-collector';
import { RolloutManager } from './rollout-manager';
import { PolicyEvaluationObservation } from './types';
import { RegressionFixture } from '../transaction-policy-regression-testing';

export interface RolloutCoordinatorOptions {
  registry: {
    getPolicy(policyId: string, version: string): any;
    tryGetPolicy(policyId: string, version: string): any;
  };
  store: {
    getActive(environment: string, policyId: string): any | null;
    activate(next: { environment: string; policyId: string; version: string; fingerprint: string; deploymentId: string; activatedAt: string; previousVersion: string | null }, options?: { simulateFailure?: boolean }): any;
    restore(previous: any | null, environment: string, policyId: string): any;
    verifyActive(environment: string, policyId: string, version: string, deploymentId?: string): boolean;
  };
  audit?: any;
  collector?: MetricsCollector;
  manager?: RolloutManager;
  clock?: () => string;
  fixtures?: RegressionFixture[];
}

export class RolloutCoordinator {
  private readonly clock: () => string;
  private readonly manager: RolloutManager;
  private readonly collector: MetricsCollector;

  constructor(options: RolloutCoordinatorOptions) {
    this.clock = options.clock ?? (() => new Date().toISOString());
    this.manager = options.manager ?? new RolloutManager(this.clock);
    this.collector = options.collector ?? new MetricsCollector({ fixtures: options.fixtures });
  }

  /** Create a new rollout */
  createRollout(request: CreateRolloutRequest): RolloutRecord {
    return this.manager.createRollout(request);
  }

  /** Evaluate a stage given observations */
  evaluateStage(
    rolloutId: string,
    observations: PolicyEvaluationObservation[],
    options: EvaluateStageOptions = {},
  ): RolloutEvaluationResult {
    const record = this.manager.getRollout(rolloutId);
    if (!record) {
      throw new Error(`Rollout "${rolloutId}" not found`);
    }

    const now = this.clock();

    // Aggregate metrics from observations
    const canaryMetrics = this.collector.aggregateMetrics(
      observations,
      record.policyId,
      record.targetVersion,
      { start: record.stageStartedAt ?? now, end: now },
    );

    // Get baseline metrics
    const baselineMetrics = this.collector.createBaselineSnapshot(
      record.environment,
      { start: record.stageStartedAt ?? now, end: now },
    );

    // Compute comparison
    const metricComparison = this.collector.computeMetricComparison(
      baselineMetrics,
      canaryMetrics,
    );

    // Evaluate the current stage
    const stageEvaluation = this.manager.evaluateCurrentStage(
      rolloutId,
      canaryMetrics,
      baselineMetrics,
    );

    // Determine next stage name
    const nextStageName = stageEvaluation.nextStageName;

    // Build the evaluation result
    const evaluation: RolloutEvaluationResult = {
      rollout: record,
      evaluatedAt: now,
      window: { start: record.stageStartedAt ?? now, end: now },
      canaryMetrics,
      baselineMetrics,
      metricComparison,
      versionComparison: null,
      stageEvaluation: {
        decision: stageEvaluation.decision,
        eligibleForPromotion: stageEvaluation.decision !== 'not_ready' || stageEvaluation.decision === 'promote',
        canarySufficientSample: canaryMetrics.sampleSize >= (this.manager as any)?.records.get(rolloutId)?.stages?.[this.manager.getRollout(rolloutId)?.currentStageIndex]?.promotionCriteria?.minimumSampleSize ?? 50,
        baselineSufficientSample: true,
        missingMetrics: [],
        promotionChecks: [],
        pauseTriggers: stageEvaluation.pauseTriggerMetrics ?? [],
        rollbackTriggers: stageEvaluation.rollbackTriggerMetrics ?? [],
        reasons: stageEvaluation.reasons ?? [],
      },
      nextStageName,
    };

    return evaluation;
  }

  /** Review a paused rollout and decide action */
  reviewPausedRollout(
    rolloutId: string,
    request: ReviewPausedRolloutRequest,
  ): { record: RolloutRecord; error?: string } {
    return this.manager.resumeRollout(rolloutId, request.actor);
  }

  /** Get active policy configuration for a rollout environment */
  getActiveConfiguration(
    environment: string,
    policyId: string,
  ): RolloutRecord | null {
    const record = this.manager.getRollout(
      this.manager.getAllRollouts().find((r) => r.environment === environment && r.policyId === policyId)?.rolloutId ?? '',
    );
    return record ?? null;
  }

  /** List all rollouts */
  listRollouts(): RolloutRecord[] {
    return this.manager.getAllRollouts();
  }
}

export function createRolloutCoordinator(options: RolloutCoordinatorOptions): RolloutCoordinator {
  return new RolloutCoordinator(options);
}
