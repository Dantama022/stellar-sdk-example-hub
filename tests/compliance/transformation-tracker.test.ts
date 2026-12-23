import { createEmptyRegistry, stableDigest } from '../../examples/compliance/dataset-provenance';
import { registerSourceDataset } from '../../examples/compliance/source-registry';
import { recordTransformation } from '../../examples/compliance/transformation-tracker';

describe('ISSUE-544 transformation tracker', () => {
  test('records transformation and input/output relationships', () => {
    let state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1, sourceSystem: 'export' });
    state = recordTransformation(state, {
      executionId: 'tx-1',
      transformation: { name: 'normalize', version: '1.0.0' },
      inputDatasetIds: ['src-1'],
      outputDatasetId: 'ds-2',
      executedAt: '2026-01-02T00:00:00Z',
      configurationDigest: stableDigest({ op: 'normalize' }),
      toolVersion: 'test@1',
      status: 'succeeded',
      recordLineage: [{ outputRecordId: 'r1', inputRecords: [{ datasetId: 'src-1', recordId: 'r1' }], operation: 'copied' }],
    }, { datasetId: 'ds-2', schemaVersion: '1.0.0', createdAt: '2026-01-02T00:00:00Z', recordCount: 1 });

    expect(state.executions).toHaveLength(1);
    expect(state.relationships).toEqual([{ parentDatasetId: 'src-1', childDatasetId: 'ds-2', executionId: 'tx-1' }]);
  });
});
