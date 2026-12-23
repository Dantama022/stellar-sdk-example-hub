import { DEFAULT_TELEMETRY_METRICS, DEFAULT_TELEMETRY_SERVICES } from '../../examples/compliance/telemetry-fixtures/fixtures';
import {
  normalizeMeasurementValue,
  normalizeServiceId,
  normalizeTimestamp,
} from '../../examples/compliance/telemetry-normalizer';

describe('ISSUE-553 Telemetry Normalizer', () => {
  test('normalizes ISO offsets, space separators, naive UTC, and numeric epochs', () => {
    const offsetRes = normalizeTimestamp('2026-12-22T13:00:00+01:00');
    expect(offsetRes.ok).toBe(true);
    expect(offsetRes.timestampUtc).toBe('2026-12-22T12:00:00.000Z');
    expect(offsetRes.assumedUtc).toBe(false);
    expect(offsetRes.transformations.length).toBeGreaterThan(0);

    const naiveRes = normalizeTimestamp('2026-12-22 12:00:00');
    expect(naiveRes.ok).toBe(true);
    expect(naiveRes.timestampUtc).toBe('2026-12-22T12:00:00.000Z');
    expect(naiveRes.assumedUtc).toBe(true);

    const targetMs = Date.parse('2026-12-22T12:00:00.000Z');
    expect(normalizeTimestamp(targetMs).timestampUtc).toBe('2026-12-22T12:00:00.000Z');
    expect(normalizeTimestamp(Math.floor(targetMs / 1000)).timestampUtc).toBe(
      '2026-12-22T12:00:00.000Z',
    );

    expect(normalizeTimestamp('not-a-date').ok).toBe(false);
    expect(normalizeTimestamp(42).ok).toBe(false);
  });

  test('normalizes registered service aliases and rejects empty identifiers', () => {
    const alias = normalizeServiceId('  Audit_Ingestion  ', DEFAULT_TELEMETRY_SERVICES);
    expect(alias.ok).toBe(true);
    expect(alias.recognized).toBe(true);
    expect(alias.serviceId).toBe('compliance-audit-ingest');
    expect(alias.transformations).toHaveLength(1);

    const unknown = normalizeServiceId('Mystery Service', DEFAULT_TELEMETRY_SERVICES);
    expect(unknown.ok).toBe(true);
    expect(unknown.recognized).toBe(false);
    expect(unknown.serviceId).toBe('mystery-service');

    expect(normalizeServiceId('   ', DEFAULT_TELEMETRY_SERVICES).ok).toBe(false);
  });

  test('converts compatible units and rejects incompatible unit dimensions', () => {
    const latencyDef = DEFAULT_TELEMETRY_METRICS.find((m) => m.metricName === 'request.latency_p50_ms')!;
    const secToMs = normalizeMeasurementValue(0.25, 'seconds', latencyDef);
    expect(secToMs.ok).toBe(true);
    expect(secToMs.value).toBe(250);
    expect(secToMs.unit).toBe('ms');
    expect(secToMs.transformations).toHaveLength(2);

    const ratioDef = DEFAULT_TELEMETRY_METRICS.find((m) => m.metricName === 'evidence.retrieval_success_rate')!;
    const ratioToPct = normalizeMeasurementValue(0.995, 'ratio', ratioDef);
    expect(ratioToPct.ok).toBe(true);
    expect(ratioToPct.value).toBe(99.5);
    expect(ratioToPct.unit).toBe('percent');

    const badUnit = normalizeMeasurementValue(10, 'MB', latencyDef);
    expect(badUnit.ok).toBe(false);
  });
});