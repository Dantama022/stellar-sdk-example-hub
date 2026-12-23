import { createEmptyRegistry } from '../../examples/compliance/dataset-provenance';
import { registerSourceDataset } from '../../examples/compliance/source-registry';

describe('ISSUE-544 source registry', () => {
  test('registers source dataset with stable id and metadata', () => {
    const state = registerSourceDataset(createEmptyRegistry(), {
      datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 2, sourceSystem: 'manual-export'
    });
    expect(state.sources).toHaveLength(1);
    expect(state.datasets[0].datasetId).toBe('src-1');
    expect(state.datasets[0].manifestDigest).toHaveLength(64);
  });

  test('rejects duplicate registration', () => {
    const state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1 });
    expect(() => registerSourceDataset(state, { datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1 })).toThrow(/Duplicate/);
  });
});
