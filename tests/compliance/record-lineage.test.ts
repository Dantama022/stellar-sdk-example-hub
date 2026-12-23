import { createEmptyRegistry, stableDigest } from '../../examples/compliance/dataset-provenance';
import { registerSourceDataset } from '../../examples/compliance/source-registry';
import { recordTransformation } from '../../examples/compliance/transformation-tracker';
import { traceRecordLineage } from '../../examples/compliance/record-lineage';

describe('ISSUE-544 record lineage', () => {
  test('traces output record to multiple source records', () => {
    let state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'src-a', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1, sourceSystem: 'a' });
    state = registerSourceDataset(state, { datasetId: 'src-b', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1, sourceSystem: 'b' });
    state = recordTransformation(state, {
      executionId: 'tx-merge', transformation: { name: 'merge', version: '1.0.0' },
      inputDatasetIds: ['src-a', 'src-b'], outputDatasetId: 'out-1', executedAt: '2026-01-02T00:00:00Z',
      configurationDigest: stableDigest({}), toolVersion: 'test', status: 'succeeded',
      recordLineage: [{ outputRecordId: 'merged-1', inputRecords: [{ datasetId: 'src-a', recordId: 'r1' }, { datasetId: 'src-b', recordId: 'r2' }], operation: 'merged' }],
    }, { datasetId: 'out-1', schemaVersion: '1.0.0', createdAt: '2026-01-02T00:00:00Z', recordCount: 1 });

    const trace = traceRecordLineage(state, 'out-1', 'merged-1');
    expect(trace.found).toBe(true);
    expect(trace.upstream.map((u) => `${u.datasetId}:${u.recordId}`).sort()).toEqual(['src-a:r1', 'src-b:r2']);
  });

  test('flags incomplete lineage', () => {
    const state = createEmptyRegistry();
    const trace = traceRecordLineage(state, 'missing', 'r1');
    expect(trace.found).toBe(false);
    expect(trace.incomplete).toBe(true);
  });
});
