import {
  ComplianceDependencyGraph,
  ComplianceGraphNode,
  DependencyEdge,
  GraphBuildIssue,
  GraphBuildResult,
  RELATIONSHIP_RULES,
  createEmptyGraph,
} from './evidence-dependency-graph';

export function buildDependencyGraph(
  nodes: ComplianceGraphNode[],
  edges: DependencyEdge[],
): GraphBuildResult {
  const graph = createEmptyGraph();
  const issues: GraphBuildIssue[] = [];

  for (const node of nodes) {
    if (graph.nodes.has(node.id)) {
      issues.push({
        level: 'error',
        code: 'DUPLICATE_NODE_ID',
        message: `Duplicate node identifier: ${node.id}`,
        nodeIds: [node.id],
      });
      continue;
    }
    graph.nodes.set(node.id, node);
    graph.adjacency.set(node.id, []);
    graph.reverseAdjacency.set(node.id, []);
  }

  const seenEdgeIds = new Set<string>();
  const seenEdgeKeys = new Set<string>();

  for (const edge of edges) {
    if (seenEdgeIds.has(edge.id)) {
      issues.push({
        level: 'error',
        code: 'DUPLICATE_EDGE_ID',
        message: `Duplicate relationship identifier: ${edge.id}`,
        edgeIds: [edge.id],
      });
      continue;
    }
    seenEdgeIds.add(edge.id);

    const key = `${edge.from}|${edge.to}|${edge.type}`;
    if (seenEdgeKeys.has(key)) {
      issues.push({
        level: 'error',
        code: 'DUPLICATE_RELATIONSHIP',
        message: `Duplicate relationship ${edge.type} from ${edge.from} to ${edge.to}.`,
        edgeIds: [edge.id],
        nodeIds: [edge.from, edge.to],
      });
      continue;
    }
    seenEdgeKeys.add(key);

    const fromNode = graph.nodes.get(edge.from);
    const toNode = graph.nodes.get(edge.to);
    if (!fromNode) {
      issues.push({
        level: 'error',
        code: 'MISSING_REFERENCE',
        message: `Edge ${edge.id} references missing source node ${edge.from}.`,
        edgeIds: [edge.id],
        nodeIds: [edge.from],
      });
      continue;
    }
    if (!toNode) {
      issues.push({
        level: 'error',
        code: 'MISSING_REFERENCE',
        message: `Edge ${edge.id} references missing target node ${edge.to}.`,
        edgeIds: [edge.id],
        nodeIds: [edge.to],
      });
      continue;
    }

    const rule = RELATIONSHIP_RULES[edge.type];
    if (!rule) {
      issues.push({
        level: 'error',
        code: 'UNKNOWN_RELATIONSHIP_TYPE',
        message: `Unknown relationship type: ${String(edge.type)}.`,
        edgeIds: [edge.id],
      });
      continue;
    }

    if (!rule.from.includes(fromNode.type) || !rule.to.includes(toNode.type)) {
      issues.push({
        level: 'error',
        code: 'INVALID_RELATIONSHIP',
        message: `Invalid relationship ${edge.type} from ${fromNode.type}(${edge.from}) to ${toNode.type}(${edge.to}).`,
        edgeIds: [edge.id],
        nodeIds: [edge.from, edge.to],
      });
      continue;
    }

    graph.edges.push(edge);
    graph.adjacency.get(edge.from)!.push(edge);
    graph.reverseAdjacency.get(edge.to)!.push(edge);
  }

  return { graph, issues };
}

export function getOutgoing(graph: ComplianceDependencyGraph, nodeId: string, type?: DependencyEdge['type']): DependencyEdge[] {
  return (graph.adjacency.get(nodeId) || []).filter((e) => (type ? e.type === type : true));
}

export function getIncoming(graph: ComplianceDependencyGraph, nodeId: string, type?: DependencyEdge['type']): DependencyEdge[] {
  return (graph.reverseAdjacency.get(nodeId) || []).filter((e) => (type ? e.type === type : true));
}
