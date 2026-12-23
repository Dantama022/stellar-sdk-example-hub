import { PolicyEvaluationObservation, PolicyMetricsSnapshot, TransactionPolicy } from './types';
import { computeNormalizedPolicyFingerprint, computePolicyFingerprint, RegressionFixture } from './fingerprint';
import { createBaselineTestCases, createV2TestCases } from '../transaction-policy-regression-testing';
import { TransactionPolicy as BaseTxPolicy } from '../transaction-policy-engine/types';
import { PolicyVersionRecord } from '../transaction-policy-regression-testing/types';

export interface MetricsCollectorOptions {
  clock?: () => string;
  fixtures?: RegressionFixture[];
  baselinePolicies?: PolicyVersionRecord[];
}

export class MetricsCollector {
  private readonly clock: () => string;
  private readonly fixtures: RegressionFixture[];
  private readonly baselinePolicies: PolicyVersionRecord[];

  constructor(options: MetricsCollectorOptions = {}) {
    this.clock = options.clock ?? (() => new Date().toISOString());
    this.fixtures = options.fixtures ?? [];
    this.baselinePolicies = options.baselinePolicies ?? [];
  }

  /** Record a single policy evaluation observation for a workflow */
  recordObservation(observation: PolicyEvaluationObservation): void {
    // Observations are stored for metric aggregation in windows
  }

  /** Aggregate observations into a metrics snapshot for a policy version */
  aggregateMetrics(
    observations: PolicyEvaluationObservation[],
    policyId: string,
    policyVersion: string,
    window: { start: string; end: string },
  ): PolicyMetricsSnapshot {
    const sampleSize = observations.length;
    if (sampleSize === 0) {
      return {
        policyId,
        policyVersion,
        windowStart: window.start,
        windowEnd: window.end,
        sampleSize: 0,
        approvedCount: 0,
        rejectedCount: 0,
        manualReviewCount: 0,
        indeterminateCount: 0,
        evaluationFailureCount: 0,
        approvalRate: null,
        rejectionRate: null,
        manualReviewRate: null,
        indeterminateRate: null,
        evaluationFailureRate: null,
        averageLatencyMs: null,
        p95LatencyMs: null,
      };
    }

    let approvedCount = 0;
    let rejectedCount = 0;
    let manualReviewCount = 0;
    let indeterminateCount = 0;
    let evaluationFailureCount = 0;
    let totalLatencyMs = 0;

    for (const obs of observations) {
      if (obs.outcome === 'allow') {
        approvedCount++;
      } else if (obs.outcome === 'deny') {
        rejectedCount++;
      } else if (obs.outcome === 'manual_review') {
        manualReviewCount++;
      } else if (obs.outcome === 'indeterminate' || obs.outcome === 'unknown') {
        indeterminateCount++;
      }

      if (obs.evaluationFailed) {
        evaluationFailureCount++;
      }

      totalLatencyMs += obs.latencyMs;
    }

    const averageLatencyMs = totalLatencyMs / sampleSize;

    // Compute p95 latency
    const sortedLatencies = observations
      .map((obs) => obs.latencyMs)
      .sort((a, b) => a - b);
    const p95Index = Math.min(Math.ceil(0.95 * sampleSize) - 1, sampleSize - 1);
    const p95LatencyMs = sortedLatencies[p95Index];

    const approvalRate = sampleSize > 0 ? approvedCount / sampleSize : null;
    const rejectionRate = sampleSize > 0 ? rejectedCount / sampleSize : null;
    const manualReviewRate = sampleSize > 0 ? manualReviewCount / sampleSize : null;
    const indeterminateRate = sampleSize > 0 ? indeterminateCount / sampleSize : null;
    const evaluationFailureRate = sampleSize > 0 ? evaluationFailureCount / sampleSize : null;

    return {
      policyId,
      policyVersion,
      windowStart: window.start,
      windowEnd: window.end,
      sampleSize,
      approvedCount,
      rejectedCount,
      manualReviewCount,
      indeterminateCount,
      evaluationFailureCount,
      approvalRate,
      rejectionRate,
      manualReviewRate,
      indeterminateRate,
      evaluationFailureRate,
      averageLatencyMs,
      p95LatencyMs,
    };
  }

  /** Create a snapshot from a PolicyTestRunner run */
  snapshotFromRun(
    runner: any,
    testCases: any[],
    policyVersion: string,
    window: { start: string; end: string },
  ): PolicyMetricsSnapshot {
    const results = runner.runSuite(testCases);
    const observations: PolicyEvaluationObservation[] = results.results.map(
      (result: any) => ({
        workflowId: result.testCaseId,
        policyId: results.policyId || 'unknown',
        policyVersion,
        outcome: result.status as PolicyEvaluationObservation['outcome'],
        evaluationFailed: result.mismatches.length > 0,
        latencyMs: 0, // Default since PolicyTestRunner doesn't track latency
        timestamp: this.clock(),
      }),
    );

    return this.aggregateMetrics(observations, results.policyId || 'unknown', policyVersion, window);
  }

  /** Create baseline metrics snapshot */
  createBaselineSnapshot(
    environment: string,
    window: { start: string; end: string },
  ): PolicyMetricsSnapshot {
    const policies = this.baselinePolicies.filter(
      (p) => p.metadata?.environment === environment || !p.metadata,
    );
    const testCases = this.fixtures.length > 0 ? this.fixtures : createBaselineTestCases();
    const runner = new (require('../transaction-policy-regression-testing/test-runner').PolicyTestRunner)(
      policies,
    );
    return this.snapshotFromRun(runner, testCases, '1.0.0', window);
  }
}
