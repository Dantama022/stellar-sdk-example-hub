import {
  createDeduplicationState,
  deduplicateTelemetryRecords,
} from '../../examples/compliance/telemetry-deduplicator';
import { buildDefaultTelemetryConfig } from '../../examples/compliance/telemetry-fixtures/fixtures';
import { validateTelemetryRecord } from '../../examples/compliance/telemetry-schema-validator';
import { MeasurementRecord } from '../../examples/compliance/telemetry-types';

describe('ISSUE-553 Telemetry Deduplicator', () => {
  const config = buildDefaultTelemetryConfig();
  const referenceIso = '2026-12-22T12:10:00.000Z';

  function norm(raw: unknown, idx: number, batchId = 'b1'): MeasurementRecord {
    const res = validateTelemetryRecord(raw, { batchId, arrivalIndex: idx, referenceIso, config });
    return res.normalized!;
  }

  test('detects exact duplicates, conflicting IDs, potential duplicates, and repeated batches', () => {
    const base = {
      serviceId: 'compliance-evidence-api',
      metricName: 'service.availability',
      value: 99.9,
      unit: 'percent',
      timestamp: '2026-12-22T12:00:00.000Z',
      source: {
        sourceSystem: 'app',
        collectorId: 'col-1',
        environment: 'staging',
        ingestionChannel: 'http',
      },
    };

    const records = [
      norm({ ...base, eventId: 'd-1' }, 0),
      norm({ ...base, eventId: 'd-1' }, 1), // exact duplicate
      norm({ ...base, eventId: 'd-1', value: 40.0 }, 2), // conflicting duplicate
      norm({ ...base, eventId: 'd-near', timestamp: '2026-12-22T12:00:03.000Z' }, 3), // potential duplicate
    ];

    const state = createDeduplicationState();
    const first = deduplicateTelemetryRecords(records, {
      batchId: 'b-dedup',
      potentialDuplicateWindowSeconds: 5,
      discardPotentialDuplicates: false,
      state,
    });

    expect(first.exactCount).toBe(1);
    expect(first.conflictingCount).toBe(1);
    expect(first.potentialCount).toBe(1);
    expect(first.uniqueRecords).toHaveLength(2);
    expect(first.uniqueRecords[1].qualityFlag).toBe('suspicious');
    expect(first.duplicateRecords.find((d) => d.reason === 'conflicting_duplicate')?.differingFields).toContain('value');

    // Re-ingest same batch ID -> all marked repeated_batch.
    const repeat = deduplicateTelemetryRecords(records, {
      batchId: 'b-dedup',
      potentialDuplicateWindowSeconds: 5,
      discardPotentialDuplicates: false,
      state,
    });
    expect(repeat.repeatedBatchCount).toBe(4);
    expect(repeat.uniqueRecords).toHaveLength(0);
  });
});