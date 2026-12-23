import {
  buildCleanTelemetryBatch,
  buildDefaultTelemetryConfig,
  loadSampleTelemetryFixture,
} from '../../examples/compliance/telemetry-fixtures/fixtures';
import { ingestTelemetryBatch } from '../../examples/compliance/telemetry-ingestion';

describe('ISSUE-553 Telemetry Quality Scorer', () => {
  test('scores clean deterministic batch highly and reproduces identical scores', () => {
    const config = buildDefaultTelemetryConfig();
    const records = buildCleanTelemetryBatch();

    const run1 = ingestTelemetryBatch({
      batchId: 'clean-b1',
      ingestedAt: '2026-12-22T12:05:00.000Z',
      records,
      config,
    });
    const run2 = ingestTelemetryBatch({
      batchId: 'clean-b1',
      ingestedAt: '2026-12-22T12:05:00.000Z',
      records,
      config,
    });

    expect(run1.report.qualityScore.overallScore).toBe(100);
    expect(run1.report.qualityScore.rating).toBe('excellent');
    expect(run1.report.qualityScore.hasCriticalFailures).toBe(false);
    expect(run1.report.qualityScore).toEqual(run2.report.qualityScore);
  });

  test('caps overall score when critical validation or contradiction failures occur', () => {
    const fixture = loadSampleTelemetryFixture();
    const config = buildDefaultTelemetryConfig();

    const result = ingestTelemetryBatch({
      batchId: fixture.batchId,
      ingestedAt: '2026-12-22T12:10:00.000Z',
      records: fixture.records,
      config,
    });

    const score = result.report.qualityScore;
    expect(score.hasCriticalFailures).toBe(true);
    expect(score.overallScore).toBeLessThanOrEqual(config.criticalScoreCap);
    expect(['poor', 'critical']).toContain(score.rating);
    expect(score.dimensions).toHaveLength(6);
  });
});