import { buildInvestigationGraph, getHighlyConnectedNodeIds } from '../../examples/compliance/investigation-graph';
import { sampleAuditDataset } from '../../examples/compliance/fixtures/audit-correlation.fixture';

describe('ISSUE-541 investigation graph', () => {
  test('builds typed nodes and edges and finds highly connected nodes', () => {
    const graph = buildInvestigationGraph(sampleAuditDataset);
    expect(graph.nodes.some((n) => n.type === 'decision')).toBe(true);
    expect(graph.nodes.some((n) => n.type === 'transaction')).toBe(true);
    expect(graph.edges.length).toBeGreaterThan(0);
    const hubs = getHighlyConnectedNodeIds(graph, 2);
    expect(Array.isArray(hubs)).toBe(true);
  });
});
