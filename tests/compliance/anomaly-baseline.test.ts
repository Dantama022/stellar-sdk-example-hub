import {
  calculateBaseline,
  computeRollingAverages,
} from '../../examples/compliance/anomaly-baseline';
import { createAnomalyFixtures } from '../../examples/compliance/anomaly-fixtures/fixtures';

describe('ISSUE-554 Anomaly Baseline Calculation', () => {
  test('computes mean, population stdDev, rolling averages, and bounds accurately', () => {
    const fx = createAnomalyFixtures();
    const baseline = calculateBaseline(
      fx.historicalObservations,
      'compliance-audit-ingest',
      'audit.processing_delay_ms',
      {
        minSamples: 5,
        rollingWindowSize: 3,
        stdDevThreshold: 3,
        percentageDeviationThreshold: 50,
        expectedIntervalSeconds: 60,
      },
    );

    expect(baseline.sufficient).toBe(true);
    expect(baseline.sampleCount).toBe(10);
    expect(baseline.mean).toBe(120);
    expect(baseline.stdDev).toBeCloseTo(2.7928, 3);
    expect(baseline.minObserved).toBe(115);
    expect(baseline.maxObserved).toBe(125);
    expect(baseline.rollingAverages).toHaveLength(10);
    expect(baseline.pctUpperBound).toBe(180);
    expect(baseline.pctLowerBound).toBe(60);

    const rolling = computeRollingAverages(
      fx.historicalObservations.filter((o) => o.serviceId === 'compliance-audit-ingest').slice(0, 3),
      2,
    );
    expect(rolling[0].rollingAverage).toBe(115);
    expect(rolling[1].rollingAverage).toBe(118.5);
    expect(rolling[2].rollingAverage).toBe(120);
  });

  test('reports insufficient historical data explicitly without fabricating statistics', () => {
    const fx = createAnomalyFixtures();
    const sparse = calculateBaseline(
      fx.historicalObservations,
      'compliance-archiver',
      'request.latency_p99_ms',
      {
        minSamples: 5,
        rollingWindowSize: 3,
        stdDevThreshold: 3,
        percentageDeviationThreshold: 50,
        expectedIntervalSeconds: 60,
      },
    );

    expect(sparse.sufficient).toBe(false);
    expect(sparse.sampleCount).toBe(2);
    expect(sparse.mean).toBeNull();
    expect(sparse.stdDev).toBeNull();
    expect(sparse.insufficientDataReason).toContain('minimum required is 5');
  });
});