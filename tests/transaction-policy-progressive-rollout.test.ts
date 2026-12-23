import {
  assignWorkflowsDeterministic,
  canaryAllocationPercentage,
  computeNormalizedPolicyFingerprint,
  createRolloutCoordinator,
  defaultClock,
  deterministicWorkflowHash,
  evaluatePromotionCriteria,
  evaluatePauseConditions,
  evaluateRollbackConditions,
  formatRolloutDemoConsole,
  runRolloutDemo,
} from '../examples/transaction-policy-progressive-rollout';

import { PolicyMetricsSnapshot } from '../examples/transaction-policy-progressive-rollout/metrics-collector';
import { RolloutManager } from '../examples/transaction-policy-progressive-rollout/rollout-manager';
import { RolloutStatus } from '../examples/transaction-policy-progressive-rollout/types';

describe('transaction-policy-progressive-rollout', () => {
  const clock = defaultClock;

  it('deterministic workflow hash produces consistent results', () => {
    const hash1 = deterministicWorkflowHash('wf-001', 0);
    const hash2 = deterministicWorkflowHash('wf-001', 0);
    expect(hash1).toBe(hash2);
    expect(hash1).toBeGreaterThanOrEqual(0);
    expect(hash1).toBeLessThan(100);
  });

  it('deterministic assignment distributes workflows across buckets', () => {
    const workflowIds = [
      'wf-001', 'wf-002', 'wf-003', 'wf-004', 'wf-005',
      'wf-006', 'wf-007', 'wf-008', 'wf-009', 'wf-010',
    ];
    const result = assignWorkflowsDeterministic({
      policyId: 'treasury-payments',
      baselineVersion: '1.0.0',
      targetVersion: '2.0.0',
      allocationPercentage: 30,
      workflowIds,
    });
    expect(result.assignments.length).toBe(10);
    expect(result.canaryWorkflowIds.length).toBeGreaterThan(0);
    expect(result.baselineWorkflowIds.length).toBeGreaterThan(0);
    // Verify all assignments are either canary or baseline
    for (const assignment of result.assignments) {
      expect(['canary', 'baseline']).toContain(assignment.assignedTo);
    }
  });

  it('canary allocation percentage calculates correctly', () => {
    const { baselineCount, canaryCount } = canaryAllocationPercentage(
      100,
      20,
    );
    expect(canaryCount).toBe(20);
    expect(baselineCount).toBe(80);

    const { baselineCount: bc2, canaryCount: cc2 } = canaryAllocationPercentage(
      100,
      35,
    );
    expect(cc2).toBe(Math.floor(35));
    expect(bc2).toBe(100 - cc2);
  });

  it('policy fingerprint is deterministic and normalized', () => {
    const { TransactionPolicy } = require('../transaction-policy-engine/types');
    const policy1: TransactionPolicy = {
      version: '1.0.0',
      name: 'test-policy',
      rules: [
        { id: 'rule-1', type: 'allowed_assets', assets: ['native'] },
        { id: 'rule-2', type: 'max_fee', maxFeeStroops: '1000' },
      ],
      metadata: { schemaVersion: '1' },
    };
    const fp1 = computeNormalizedPolicyFingerprint(policy1);
    const fp2 = computeNormalizedPolicyFingerprint(policy1);
    expect(fp1).toHaveLength(64);
    expect(fp1).toBe(fp2);
  });

  it('equivalent policies produce matching fingerprints', () => {
    const { TransactionPolicy } = require('../transaction-policy-engine/types');
    const policyA: TransactionPolicy = {
      version: '1.0.0',
      name: 'test-policy',
      rules: [
        { id: 'rule-1', type: 'allowed_assets', assets: ['native'] },
        { id: 'rule-2', type: 'max_fee', maxFeeStroops: '1000' },
      ],
      metadata: { schemaVersion: '1' },
    };
    const policyB: TransactionPolicy = {
      version: '1.0.0',
      name: 'test-policy',
      rules: [
        { id: 'rule-2', type: 'max_fee', maxFeeStroops: '1000' },
        { id: 'rule-1', type: 'allowed_assets', assets: ['native'] },
      ],
      metadata: { schemaVersion: '1' },
    };
    // Rules are sorted in normalizePolicyForFingerprint, so these should match
    const fpA = computeNormalizedPolicyFingerprint(policyA);
    const fpB = computeNormalizedPolicyFingerprint(policyB);
    expect(fpA).toBe(fpB);
  });

  it('evaluate promotion criteria with sufficient samples', () => {
    const criteria = {
      minimumSampleSize: 10,
      baselineMinimumSampleSize: 10,
      observationWindowMs: 60_000,
      thresholds: [],
      requireBaselineComparison: false,
      requireVersionComparison: false,
    };

    const canaryMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '2.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      sampleSize: 50,
      approvedCount: 40,
      rejectedCount: 10,
      manualReviewCount: 0,
      indeterminateCount: 0,
      evaluationFailureCount: 0,
      approvalRate: 0.8,
      rejectionRate: 0.2,
      manualReviewRate: 0,
      indeterminateRate: 0,
      evaluationFailureRate: 0,
      averageLatencyMs: 100,
      p95LatencyMs: 200,
    };

    const baselineMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '1.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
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
      averageLatencyMs: 95,
      p95LatencyMs: 180,
    };

    const result = evaluatePromotionCriteria(criteria, canaryMetrics, baselineMetrics, '2.0.0', '1.0.0');
    expect(result.decision).toBe('promote');
    expect(result.eligibleForPromotion).toBe(true);
    expect(result.canarySufficientSample).toBe(true);
    expect(result.baselineSufficientSample).toBe(true);
  });

  it('evaluate promotion criteria with insufficient canary sample', () => {
    const criteria = {
      minimumSampleSize: 50,
      baselineMinimumSampleSize: 10,
      observationWindowMs: 60_000,
      thresholds: [],
      requireBaselineComparison: false,
      requireVersionComparison: false,
    };

    const canaryMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '2.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      sampleSize: 20,
      approvedCount: 16,
      rejectedCount: 4,
      manualReviewCount: 0,
      indeterminateCount: 0,
      evaluationFailureCount: 0,
      approvalRate: 0.8,
      rejectionRate: 0.2,
      manualReviewRate: 0,
      indeterminateRate: 0,
      evaluationFailureRate: 0,
      averageLatencyMs: 100,
      p95LatencyMs: 200,
    };

    const baselineMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '1.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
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
      averageLatencyMs: 95,
      p95LatencyMs: 180,
    };

    const result = evaluatePromotionCriteria(criteria, canaryMetrics, baselineMetrics, '2.0.0', '1.0.0');
    expect(result.decision).toBe('not_ready');
    expect(result.eligibleForPromotion).toBe(false);
    expect(result.canarySufficientSample).toBe(false);
  });

  it('evaluate pause conditions', () => {
    const conditions: any[] = [
      {
        id: 'high-rejection',
        metric: 'rejectionRate',
        operator: 'gte' as const,
        threshold: 0.25,
      },
    ];

    const canaryMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '2.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      sampleSize: 50,
      approvedCount: 35,
      rejectedCount: 15,
      manualReviewCount: 0,
      indeterminateCount: 0,
      evaluationFailureCount: 0,
      approvalRate: 0.7,
      rejectionRate: 0.3,
      manualReviewRate: 0,
      indeterminateRate: 0,
      evaluationFailureRate: 0,
      averageLatencyMs: 100,
      p95LatencyMs: 200,
    };

    const { triggers, eligibleForResume } = evaluatePauseConditions(conditions, canaryMetrics, {} as PolicyMetricsSnapshot);
    expect(triggers.length).toBeGreaterThan(0);
    expect(eligibleForResume).toBe(false);
  });

  it('evaluate rollback conditions trigger on high failure rate', () => {
    const conditions: any[] = [
      {
        id: 'high-failure',
        metric: 'evaluationFailureRate',
        operator: 'gte' as const,
        threshold: 0.05,
      },
    ];

    const canaryMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '2.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      sampleSize: 50,
      approvedCount: 40,
      rejectedCount: 5,
      manualReviewCount: 0,
      indeterminateCount: 0,
      evaluationFailureCount: 3,
      evaluationFailureRate: 0.06,
      approvalRate: 0.8,
      rejectionRate: 0.1,
      manualReviewRate: 0,
      indeterminateRate: 0,
      averageLatencyMs: 100,
      p95LatencyMs: 200,
    };

    const { triggers, shouldRollback } = evaluateRollbackConditions(conditions, canaryMetrics, {} as PolicyMetricsSnapshot);
    expect(shouldRollback).toBe(true);
    expect(triggers.length).toBeGreaterThan(0);
  });

  it('evaluate rollback conditions do not trigger when rates are normal', () => {
    const conditions: any[] = [
      {
        id: 'high-failure',
        metric: 'evaluationFailureRate',
        operator: 'gte' as const,
        threshold: 0.05,
      },
    ];

    const canaryMetrics: PolicyMetricsSnapshot = {
      policyId: 'treasury-payments',
      policyVersion: '2.0.0',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      sampleSize: 50,
      approvedCount: 40,
      rejectedCount: 5,
      manualReviewCount: 0,
      indeterminateCount: 0,
      evaluationFailureCount: 1,
      evaluationFailureRate: 0.02,
      approvalRate: 0.8,
      rejectionRate: 0.1,
      manualReviewRate: 0,
      indeterminateRate: 0,
      averageLatencyMs: 100,
      p95LatencyMs: 200,
    };

    const { shouldRollback } = evaluateRollbackConditions(conditions, canaryMetrics, {} as PolicyMetricsSnapshot);
    expect(shouldRollback).toBe(false);
  });

  it('run rollout demo produces structured output', () => {
    const scenario = runRolloutDemo();
    expect(scenario.rolloutId).toBeDefined();
    expect(scenario.policyId).toBeDefined();
    expect(scenario.environment).toBeDefined();
    expect(scenario.stages.length).toBeGreaterThan(0);
    expect(scenario.canaryWorkflowIds.length).toBeGreaterThan(0);
    expect(scenario.demoConsole).toContain('Progressive Rollout Demonstration');
  });

  it('rollout manager stage lifecycle', () => {
    const manager = new (require('../examples/transaction-policy-progressive-rollout/rollout-manager').RolloutManager)(clock);

    const record = manager.createRollout({
      rolloutId: 'test-lifecycle-001',
      policyId: 'treasury-payments',
      environment: 'production',
      targetVersion: '2.0.0',
      previousActiveVersion: '1.0.0',
      actor: 'prod-deployer',
      stages: [
        { name: 'initial', allocationPercentage: 10, promotionCriteria: { minimumSampleSize: 5, baselineMinimumSampleSize: 5, observationWindowMs: 60_000, thresholds: [], requireBaselineComparison: false, requireVersionComparison: false }, pauseConditions: [], rollbackConditions: [], autoPromote: true, allowManualPromotion: true },
        { name: 'expanded', allocationPercentage: 50, promotionCriteria: { minimumSampleSize: 5, baselineMinimumSampleSize: 5, observationWindowMs: 60_000, thresholds: [], requireBaselineComparison: false, requireVersionComparison: false }, pauseConditions: [], rollbackConditions: [], autoPromote: true, allowManualPromotion: true },
      ],
    });

    expect(record.status).toBe('DRAFT');
    expect(record.currentStageIndex).toBe(0);
    expect(record.currentAllocationPercentage).toBe(10);

    // Advance stage
    const advanced = manager.advanceStage(record.rolloutId);
    expect(advanced.record.status).toBe('CANARY');
    expect(advanced.record.currentStageIndex).toBe(1);
    expect(advanced.record.currentAllocationPercentage).toBe(50);

    // Pause rollout
    const paused = manager.pauseRollout(record.rolloutId, 'prod-deployer', 'Safety review needed');
    expect(paused.record.status).toBe('PAUSED');
    expect(paused.record.pausedReason).toBe('Safety review needed');

    // Resume rollout
    const resumed = manager.resumeRollout(record.rolloutId, 'prod-deployer');
    expect(resumed.record.status).not.toBe('PAUSED');
  });
});
