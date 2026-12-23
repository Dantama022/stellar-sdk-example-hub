import { buildDefaultTelemetryConfig } from '../../examples/compliance/telemetry-fixtures/fixtures';
import { validateTelemetryRecord } from '../../examples/compliance/telemetry-schema-validator';

describe('ISSUE-553 Telemetry Schema Validator', () => {
  const config = buildDefaultTelemetryConfig();
  const referenceIso = '2026-12-22T12:10:00.000Z';

  test('accepts clean records and rejects malformed or incompatible records with details', () => {
    const clean = validateTelemetryRecord(
      {
        eventId: 'sv-1',
        serviceId: 'compliance-evidence-api',
        metricName: 'request.latency_p50_ms',
        value: 100,
        unit: 'ms',
        timestamp: '2026-12-22T12:00:00.000Z',
        source: {
          sourceSystem: 'app',
          collectorId: 'col-1',
          environment: 'staging',
          ingestionChannel: 'http',
        },
      },
      { batchId: 'b1', arrivalIndex: 0, referenceIso, config },
    );
    expect(clean.valid).toBe(true);
    expect(clean.qualityFlag).toBe('clean');

    const badValue = validateTelemetryRecord(
      {
        eventId: 'sv-2',
        serviceId: 'compliance-evidence-api',
        metricName: 'request.latency_p50_ms',
        value: 'slow',
        unit: 'ms',
        timestamp: '2026-12-22T12:00:00.000Z',
        source: { sourceSystem: 'app', collectorId: 'col-1' },
      },
      { batchId: 'b1', arrivalIndex: 1, referenceIso, config },
    );
    expect(badValue.valid).toBe(false);
    expect(badValue.disposition).toBe('rejected');
    expect(badValue.findings.some((f) => f.code === 'invalid_value_type')).toBe(true);

    const outOfRange = validateTelemetryRecord(
      {
        eventId: 'sv-3',
        serviceId: 'compliance-evidence-api',
        metricName: 'service.availability',
        value: 140,
        unit: 'percent',
        timestamp: '2026-12-22T12:00:00.000Z',
        source: { sourceSystem: 'app', collectorId: 'col-1' },
      },
      { batchId: 'b1', arrivalIndex: 2, referenceIso, config },
    );
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.findings.some((f) => f.code === 'value_out_of_range')).toBe(true);
  });

  test('distinguishes suspicious and incomplete records from invalid rejected records', () => {
    const suspicious = validateTelemetryRecord(
      {
        eventId: 'sv-susp',
        serviceId: 'compliance-evidence-api',
        metricName: 'request.latency_p99_ms',
        value: 15000,
        unit: 'ms',
        timestamp: '2026-12-22T12:00:00.000Z',
        source: {
          sourceSystem: 'app',
          collectorId: 'col-1',
          environment: 'staging',
          ingestionChannel: 'http',
        },
      },
      { batchId: 'b1', arrivalIndex: 0, referenceIso, config },
    );
    expect(suspicious.valid).toBe(true);
    expect(suspicious.qualityFlag).toBe('suspicious');
    // Original suspicious value must never be modified silently.
    expect(suspicious.normalized?.value).toBe(15000);

    const incomplete = validateTelemetryRecord(
      {
        eventId: 'sv-inc',
        serviceId: 'compliance-tx-processor',
        metricName: 'tx.processed_count',
        value: 50,
        unit: 'count',
        timestamp: '2026-12-22T12:00:00.000Z',
        source: { sourceSystem: 'app', collectorId: 'col-1' },
      },
      { batchId: 'b1', arrivalIndex: 1, referenceIso, config },
    );
    expect(incomplete.valid).toBe(true);
    expect(incomplete.qualityFlag).toBe('incomplete');
  });
});