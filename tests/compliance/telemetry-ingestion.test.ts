import {
  buildDefaultTelemetryConfig,
  loadSampleTelemetryFixture,
} from '../../examples/compliance/telemetry-fixtures/fixtures';
import { ingestTelemetryBatch } from '../../examples/compliance/telemetry-ingestion';
import {
  formatTelemetryReportJson,
  formatTelemetryReportText,
} from '../../examples/compliance/telemetry-quality-report';

describe('ISSUE-553 Telemetry Ingestion & Reporting Pipeline', () => {
  test('ingests local JSON fixture, classifies all record types, blocks repeat batch, and formats reports', () => {
    const fixture = loadSampleTelemetryFixture();
    const config = buildDefaultTelemetryConfig();

    const first = ingestTelemetryBatch({
      batchId: fixture.batchId,
      ingestedAt: '2026-12-22T12:10:00.000Z',
      records: fixture.records,
      config,
    });

    const s = first.report.summary;
    expect(s.totalReceived).toBe(22);
    expect(s.rejectedCount).toBe(3); // evt-018 bad type, evt-019 bad unit, evt-022 bad timestamp
    expect(s.exactDuplicateCount).toBe(1); // evt-001 repeat
    expect(s.conflictingDuplicateCount).toBe(1); // evt-008 conflict
    expect(s.potentialDuplicateCount).toBe(1); // evt-017 near match
    expect(s.incompleteCount).toBe(1); // evt-020 missing recommended metadata
    expect(s.suspiciousCount).toBeGreaterThanOrEqual(2); // evt-017 potential dup + evt-021 spike
    expect(s.missingIntervalCount).toBeGreaterThanOrEqual(1);
    expect(s.transformationCount).toBeGreaterThan(0);

    const text = formatTelemetryReportText(first.report);
    expect(text).toContain('Telemetry Quality Report:');
    expect(text).toContain('Dimension Scores:');
    expect(text).toContain('Recommended Corrective Actions:');
    expect(text).toContain('does not represent Stellar protocol');

    const jsonParsed = JSON.parse(formatTelemetryReportJson(first.report));
    expect(jsonParsed.summary.totalReceived).toBe(22);

    // Repeat batch ingestion check
    const second = ingestTelemetryBatch({
      batchId: fixture.batchId,
      ingestedAt: '2026-12-22T12:11:00.000Z',
      records: fixture.records,
      config,
      deduplicationState: first.deduplicationState,
    });
    expect(second.report.summary.acceptedCount).toBe(0);
    expect(second.report.summary.repeatedBatchCount).toBe(19);
  });
});