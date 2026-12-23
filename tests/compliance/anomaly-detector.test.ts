import {
  DEFAULT_ANOMALY_RULES,
  detectAnomalies,
} from '../../examples/compliance/anomaly-detector';
import { createAnomalyFixtures } from '../../examples/compliance/anomaly-fixtures/fixtures';

describe('ISSUE-554 Anomaly Detector', () => {
  test('detects multi-pattern anomalies, missing intervals, and sparse baselines', () => {
    const fx = createAnomalyFixtures();
    const result = detectAnomalies({
      historicalObservations: fx.historicalObservations,
      evaluationObservations: fx.evaluationObservations,
      rules: DEFAULT_ANOMALY_RULES,
      evaluatedAt: fx.evaluatedAt,
    });

    const patterns = new Set(result.findings.map((f) => f.pattern));
    expect(patterns.has('dependency_degradation')).toBe(true);
    expect(patterns.has('processing_delay_spike')).toBe(true);
    expect(patterns.has('latency_anomaly')).toBe(true);
    expect(patterns.has('retrieval_success_drop')).toBe(true);
    expect(patterns.has('queue_backlog_growth')).toBe(true);
    expect(patterns.has('failure_rate_increase')).toBe(true);
    expect(patterns.has('irregular_interval')).toBe(true);

    // Zero-variance dependency.health series must not emit NaN z-scores.
    const depFinding = result.findings.find(
      (f) => f.serviceId === 'compliance-horizon-adapter' && f.pattern === 'dependency_degradation',
    );
    expect(depFinding).toBeDefined();
    expect(depFinding?.zScore).toBeNull();

    // Insufficient data explicitly tracked for sparse archiver series.
    expect(result.insufficientData.map((i) => i.serviceId)).toContain('compliance-archiver');
  });
});