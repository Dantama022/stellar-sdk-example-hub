import { checkTelemetryConsistency } from '../../examples/compliance/telemetry-consistency-checker';
import {
  DEFAULT_TELEMETRY_METRICS,
  buildDefaultTelemetryConfig,
} from '../../examples/compliance/telemetry-fixtures/fixtures';
import { validateTelemetryRecord } from '../../examples/compliance/telemetry-schema-validator';
import { MeasurementRecord } from '../../examples/compliance/telemetry-types';

describe('ISSUE-553 Telemetry Consistency Checker', () => {
  const config = buildDefaultTelemetryConfig();
  const referenceIso = '2026-12-22T12:10:00.000Z';

  function norm(raw: unknown, idx: number): MeasurementRecord {
    return validateTelemetryRecord(raw, { batchId: 'cb', arrivalIndex: idx, referenceIso, config })
      .normalized!;
  }

  test('detects missing intervals, out-of-order samples, mixed units, service ID drift, and contradictions', () => {
    const records: MeasurementRecord[] = [
      norm(
        {
          eventId: 'c1',
          serviceId: 'compliance-audit-ingest',
          metricName: 'audit.events_ingested',
          value: 100,
          unit: 'count',
          timestamp: '2026-12-22T12:00:00.000Z',
          source: { sourceSystem: 'app', collectorId: 'col-audit', environment: 'staging', ingestionChannel: 'grpc' },
        },
        0,
      ),
      norm(
        {
          eventId: 'c2',
          serviceId: 'audit-ingest', // raw serviceId drift on same collector
          metricName: 'audit.events_ingested',
          value: 110,
          unit: 'count',
          timestamp: '2026-12-22T12:04:00.000Z', // 4m gap (missed 3 samples)
          source: { sourceSystem: 'app', collectorId: 'col-audit', environment: 'staging', ingestionChannel: 'grpc' },
        },
        1,
      ),
      norm(
        {
          eventId: 'c3',
          serviceId: 'compliance-audit-ingest',
          metricName: 'audit.events_failed',
          value: 200, // exceeds ingested=100
          unit: 'count',
          timestamp: '2026-12-22T12:00:00.000Z',
          source: { sourceSystem: 'app', collectorId: 'col-audit', environment: 'staging', ingestionChannel: 'grpc' },
        },
        2,
      ),
      norm(
        {
          eventId: 'c4',
          serviceId: 'compliance-evidence-api',
          metricName: 'request.latency_p50_ms',
          value: 200,
          unit: 'ms',
          timestamp: '2026-12-22T12:02:00.000Z',
          source: { sourceSystem: 'app', collectorId: 'col-api', environment: 'staging', ingestionChannel: 'http' },
        },
        3,
      ),
      norm(
        {
          eventId: 'c5',
          serviceId: 'compliance-evidence-api',
          metricName: 'request.latency_p50_ms',
          value: 0.1,
          unit: 's', // mixed raw unit
          timestamp: '2026-12-22T12:01:00.000Z', // out-of-order
          source: { sourceSystem: 'app', collectorId: 'col-api', environment: 'staging', ingestionChannel: 'http' },
        },
        4,
      ),
      norm(
        {
          eventId: 'c6',
          serviceId: 'compliance-evidence-api',
          metricName: 'request.latency_p99_ms',
          value: 150, // < p50=200
          unit: 'ms',
          timestamp: '2026-12-22T12:02:00.000Z',
          source: { sourceSystem: 'app', collectorId: 'col-api', environment: 'staging', ingestionChannel: 'http' },
        },
        5,
      ),
    ];

    const result = checkTelemetryConsistency(records, {
      metrics: DEFAULT_TELEMETRY_METRICS,
      intervalToleranceRatio: 1.5,
    });

    expect(result.missingIntervals).toHaveLength(1);
    expect(result.missingIntervals[0].estimatedMissedSamples).toBe(3);
    expect(result.outOfOrderCount).toBe(1);
    expect(result.inconsistentUnitMetrics).toContain('request.latency_p50_ms');
    expect(result.serviceIdChanges).toHaveLength(1);
    expect(result.contradictionCount).toBe(2);
  });
});