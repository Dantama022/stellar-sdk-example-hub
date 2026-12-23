/**
 * Runnable offline demo for ISSUE-553: loads the local JSON telemetry fixture,
 * normalizes timestamps/units/service IDs, detects duplicates and contradictions,
 * scores quality, tests repeated batch ingestion, and prints a readable report.
 *
 * Run: npx ts-node examples/compliance/telemetry-quality-validator.ts
 */
import {
  buildDefaultTelemetryConfig,
  loadSampleTelemetryFixture,
} from './telemetry-fixtures/fixtures';
import { ingestTelemetryBatch } from './telemetry-ingestion';
import { formatTelemetryReportText } from './telemetry-quality-report';

export function runTelemetryQualityDemo(): string {
  const fixture = loadSampleTelemetryFixture();
  const config = buildDefaultTelemetryConfig();
  const ingestedAt = '2026-12-22T12:10:00.000Z';

  const firstRun = ingestTelemetryBatch({
    batchId: fixture.batchId,
    ingestedAt,
    records: fixture.records,
    config,
  });

  const repeatedRun = ingestTelemetryBatch({
    batchId: fixture.batchId,
    ingestedAt: '2026-12-22T12:11:00.000Z',
    records: fixture.records,
    config,
    deduplicationState: firstRun.deduplicationState,
    reportId: `tqr-${fixture.batchId}-retry`,
  });

  return [
    formatTelemetryReportText(firstRun.report),
    '',
    '--- Repeated Batch Re-Ingestion Check ---',
    `Retry Batch "${repeatedRun.report.summary.batchId}": accepted=${repeatedRun.report.summary.acceptedCount}, repeatedBatchDiscarded=${repeatedRun.report.summary.repeatedBatchCount}`,
  ].join('\n');
}

if (require.main === module) {
  console.log(runTelemetryQualityDemo());
}