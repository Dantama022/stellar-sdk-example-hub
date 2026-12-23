import { createEmptyRegistry, stableDigest } from '../../examples/compliance/dataset-provenance';
import { registerSourceDataset } from '../../examples/compliance/source-registry';
import { recordTransformation } from '../../examples/compliance/transformation-tracker';
import { buildLineageGraph, traverseUpstream, traverseDownstream, findOrphanedDatasets, detectCycles } from '../../examples/compliance/lineage-graph';

describe('ISSUE-544 lineage graph', () => {
  test('builds graph and traverses upstream/downstream with bounds', () => {
    let state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'src-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 1, sourceSystem: 's' });
    state = recordTransformation(state, { executionId: 'tx-1', transformation: { name: 'normalize', version: '1' }, inputDatasetIds: ['src-1'], outputDatasetId: 'ds-2', executedAt: '2026-01-02T00:00:00Z', configurationDigest: stableDigest({}), toolVersion: 't', status: 'succeeded', recordLineage: [] }, { datasetId: 'ds-2', schemaVersion: '1.0.0', createdAt: '2026-01-02T00:00:00Z', recordCount: 1 });
    state = recordTransformation(state, { executionId: 'tx-2', transformation: { name: 'report', version: '1' }, inputDatasetIds: ['ds-2'], outputDatasetId: 'ds-3', executedAt: '2026-01-03T00:00:00Z', configurationDigest: stableDigest({}), toolVersion: 't', status: 'succeeded', recordLineage: [] }, { datasetId: 'ds-3', schemaVersion: '1.0.0', createdAt: '2026-01-03T00:00:00Z', recordCount: 1 });

    const graph = buildLineageGraph(state);
    expect(graph.nodes.some((n) => n.kind === 'dataset')).toBe(true);
    expect(traverseUpstream(state, 'ds-3', 10)).toEqual(['ds-2', 'src-1']);
    expect(traverseDownstream(state, 'src-1', 10)).toEqual(['ds-2', 'ds-3']);
    expect(traverseUpstream(state, 'ds-3', 1)).toEqual(['ds-2']); // bounded
  });

  test('detects orphaned datasets and cycles', () => {
    let state = registerSourceDataset(createEmptyRegistry(), { datasetId: 'orphan', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCount: 0, sourceSystem: 's' });
    expect(findOrphanedDatasets(state)).toEqual(['orphan']);
    // inject a cycle manually
    state = { ...state, datasets: [...state.datasets, { datasetId: 'b', version: '1', parentDatasetIds: ['orphan'], createdAt: 'x', manifestDigest: 'd' }], relationships: [...state.relationships, { parentDatasetId: 'orphan', childDatasetId: 'b', executionId: 'x' }, { parentDatasetId: 'b', childDatasetId: 'orphan', executionId: 'y' }] };
    expect(detectCycles(state).length).toBeGreaterThan(0);
  });
});
