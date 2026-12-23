import {
  buildInvestigationGraph,
  exportInvestigationGraphJson,
  makeGraphNodeId,
} from '../../examples/compliance/investigation-graph';
import { buildSyntheticAuditDataset } from '../../examples/compliance/fixtures';

describe('ISSUE-541 Investigation Graph Generation', () => {
  const dataset = buildSyntheticAuditDataset();
  const { events } = dataset;

  it('builds typed nodes and relationship edges without external graph dependencies', () => {
    const graph = buildInvestigationGraph(events);

    expect(graph.metrics.nodeCountsByType.decision).toBe(6);
    expect(graph.metrics.nodeCountsByType.transaction).toBeGreaterThanOrEqual(4);
    expect(graph.metrics.nodeCountsByType.account).toBeGreaterThanOrEqual(3);
    expect(graph.metrics.nodeCountsByType.asset).toBeGreaterThanOrEqual(2);
    expect(graph.metrics.nodeCountsByType.evidence).toBeGreaterThanOrEqual(3);
    expect(graph.metrics.nodeCountsByType.policy).toBeGreaterThanOrEqual(3);
    expect(graph.metrics.nodeCountsByType.reviewer).toBeGreaterThanOrEqual(4);

    expect(graph.metrics.edgeCountsByRelationship.shared_transaction).toBeGreaterThan(0);
    expect(graph.metrics.edgeCountsByRelationship.related_appeal).toBe(1);
    expect(graph.metrics.edgeCountsByRelationship.related_remediation).toBe(1);
  });

  it('filters edges by relationship type and isolates unlinked decisions', () => {
    const txOnly = buildInvestigationGraph(events, {
      relationshipTypes: ['shared_transaction'],
    });

    expect(txOnly.edges.every((e) => e.relationshipType === 'shared_transaction')).toBe(true);
    expect(txOnly.metrics.nodeCountsByType.account).toBe(0);
    expect(txOnly.metrics.nodeCountsByType.reviewer).toBe(0);
    // dec-001 and dec-002 share txHashShared; the other 4 decisions have unique tx hashes
    expect(txOnly.metrics.isolatedDecisionIds).toEqual([
      'dec-003',
      'dec-004',
      'dec-005',
      'dec-isolated-01',
    ]);
  });

  it('enforces BFS depth limits and excludes unrelated nodes from seed nodes', () => {
    const depth0 = buildInvestigationGraph(events, {
      seedNodeIds: ['dec-001'],
      maxDepth: 0,
      excludeUnrelated: true,
    });
    expect(depth0.nodes.map((n) => n.id)).toEqual([makeGraphNodeId('decision', 'dec-001')]);
    expect(depth0.edges).toHaveLength(0);

    const depth1 = buildInvestigationGraph(events, {
      seedNodeIds: ['dec-001'],
      maxDepth: 1,
      excludeUnrelated: true,
    });
    // Depth 1 from dec-001 reaches its entity nodes + direct remediation neighbor dec-003, not dec-isolated-01
    expect(depth1.nodes.some((n) => n.id === makeGraphNodeId('decision', 'dec-isolated-01'))).toBe(
      false,
    );
    expect(depth1.nodes.some((n) => n.type === 'transaction')).toBe(true);
    expect(depth1.nodes.some((n) => n.id === makeGraphNodeId('decision', 'dec-003'))).toBe(true);

    const depth2 = buildInvestigationGraph(events, {
      seedNodeIds: ['dec-001'],
      maxDepth: 2,
      excludeUnrelated: true,
    });
    // Depth 2 traverses dec-001 -> shared entity -> dec-002
    expect(depth2.nodes.some((n) => n.id === makeGraphNodeId('decision', 'dec-002'))).toBe(true);
    expect(depth2.nodes.some((n) => n.id === makeGraphNodeId('decision', 'dec-isolated-01'))).toBe(
      false,
    );
  });

  it('detects isolated nodes, isolated decisions, and highly connected hubs', () => {
    const withIncomplete = buildInvestigationGraph([
      ...events,
      ...dataset.incompleteAndMalformedEvents,
    ]);

    // dec-incomplete-01 has no transactions, accounts, evidence, policies, or reviewers -> degree 0
    expect(withIncomplete.metrics.isolatedNodeIds).toContain(
      makeGraphNodeId('decision', 'dec-incomplete-01'),
    );
    expect(withIncomplete.metrics.isolatedDecisionIds).toContain('dec-isolated-01');
    expect(withIncomplete.metrics.isolatedDecisionIds).toContain('dec-incomplete-01');

    // Highly connected records include dec-001 and shared entities
    expect(withIncomplete.metrics.highlyConnectedNodes.length).toBeGreaterThan(0);
    expect(withIncomplete.metrics.highlyConnectedNodes[0].degree).toBeGreaterThanOrEqual(3);

    // Excluding unrelated nodes without seeds strips degree-0 nodes
    const trimmed = buildInvestigationGraph([...events, ...dataset.incompleteAndMalformedEvents], {
      excludeUnrelated: true,
    });
    expect(
      trimmed.nodes.some((n) => n.id === makeGraphNodeId('decision', 'dec-incomplete-01')),
    ).toBe(false);
  });

  it('exports deterministic JSON representation', () => {
    const graphA = buildInvestigationGraph(events);
    const graphB = buildInvestigationGraph([...events].reverse());
    const jsonA = exportInvestigationGraphJson(graphA);
    const jsonB = exportInvestigationGraphJson(graphB);

    expect(jsonA).toBe(jsonB);
    const parsed = JSON.parse(jsonA);
    expect(parsed.nodes).toHaveLength(graphA.nodes.length);
    expect(parsed.edges).toHaveLength(graphA.edges.length);
  });
});
