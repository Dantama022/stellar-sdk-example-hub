/**
 * ISSUE-541: Investigation graph generation.
 */
import { AuditDataset, CorrelationResult } from './audit-correlation';
import { correlateDecisions } from './decision-correlation';

export type GraphNodeType = 'decision' | 'transaction' | 'account' | 'evidence' | 'policy' | 'reviewer';

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  label: string;
  attributes?: Record<string, string>;
}

export interface GraphEdge {
  id: string;
  type: CorrelationResult['relationship'] | 'references';
  from: string;
  to: string;
  explanation: string;
  sourceEventIds: string[];
}

export interface InvestigationGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  metadata: {
    generatedAt: string;
    nodeCount: number;
    edgeCount: number;
    depthLimit?: number;
    relationshipFilters?: string[];
    excludedIsolated: boolean;
  };
}

export interface GraphOptions {
  relationshipTypes?: Array<CorrelationResult['relationship']>;
  depth?: number; // max hops from seed nodes; undefined = unlimited
  seedDecisionIds?: string[];
  includeIsolated?: boolean; // default true
}

export function buildInvestigationGraph(dataset: AuditDataset, options: GraphOptions = {}): InvestigationGraph {
  const includeIsolated = options.includeIsolated ?? true;
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];

  const addNode = (node: GraphNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  };

  for (const d of dataset.decisions) {
    addNode({ id: `decision:${d.decisionId}`, type: 'decision', label: d.decisionId, attributes: { outcome: d.outcome } });
    if (d.transaction?.transactionHash) {
      const txId = `tx:${d.transaction.network}:${d.transaction.transactionHash}`;
      addNode({ id: txId, type: 'transaction', label: d.transaction.transactionHash, attributes: { network: d.transaction.network } });
      edges.push(mkEdge('references', `decision:${d.decisionId}`, txId, `Decision ${d.decisionId} references transaction ${d.transaction.transactionHash}.`, []));
    }
    for (const a of d.accounts) {
      const id = `account:${a.publicKey}`;
      addNode({ id, type: 'account', label: a.publicKey });
      edges.push(mkEdge('references', `decision:${d.decisionId}`, id, `Decision ${d.decisionId} references account ${a.publicKey}.`, []));
    }
    for (const e of d.evidence) {
      const id = `evidence:${e.evidenceId}`;
      addNode({ id, type: 'evidence', label: e.evidenceId });
      edges.push(mkEdge('references', `decision:${d.decisionId}`, id, `Decision ${d.decisionId} references evidence ${e.evidenceId}.`, []));
    }
    if (d.policy) {
      const id = `policy:${d.policy.policyId}@${d.policy.policyVersion}`;
      addNode({ id, type: 'policy', label: `${d.policy.policyId}@${d.policy.policyVersion}` });
      edges.push(mkEdge('references', `decision:${d.decisionId}`, id, `Decision ${d.decisionId} references policy ${d.policy.policyId}@${d.policy.policyVersion}.`, []));
    }
    for (const r of d.reviewers) {
      const id = `reviewer:${r.reviewerId}`;
      addNode({ id, type: 'reviewer', label: r.reviewerId });
      edges.push(mkEdge('references', `decision:${d.decisionId}`, id, `Decision ${d.decisionId} references reviewer ${r.reviewerId}.`, []));
    }
    for (const ap of d.approvals) {
      const id = `reviewer:${ap.reviewerId}`;
      addNode({ id, type: 'reviewer', label: ap.reviewerId });
      edges.push(mkEdge('references', `decision:${d.decisionId}`, id, `Decision ${d.decisionId} references reviewer ${ap.reviewerId}.`, []));
    }
  }

  const correlations = correlateDecisions(dataset, { includeRelationships: options.relationshipTypes });
  for (const c of correlations) {
    edges.push(mkEdge(c.relationship, `decision:${c.sourceDecisionId}`, `decision:${c.targetDecisionId}`, c.explanation, c.sourceEventIds));
  }

  let filteredNodes = Array.from(nodes.values());
  let filteredEdges = dedupeEdges(edges);

  if (options.seedDecisionIds && options.seedDecisionIds.length > 0) {
    const seeds = new Set(options.seedDecisionIds.map((id) => `decision:${id}`));
    const keep = boundedNeighborhood(seeds, filteredEdges, options.depth);
    filteredNodes = filteredNodes.filter((n) => keep.has(n.id));
    filteredEdges = filteredEdges.filter((e) => keep.has(e.from) && keep.has(e.to));
  } else if (options.depth !== undefined) {
    // depth without seeds: keep all decision nodes and nodes within depth from any decision
    const seeds = new Set(filteredNodes.filter((n) => n.type === 'decision').map((n) => n.id));
    const keep = boundedNeighborhood(seeds, filteredEdges, options.depth);
    filteredNodes = filteredNodes.filter((n) => keep.has(n.id));
    filteredEdges = filteredEdges.filter((e) => keep.has(e.from) && keep.has(e.to));
  }

  if (!includeIsolated) {
    const connected = new Set<string>();
    for (const e of filteredEdges) { connected.add(e.from); connected.add(e.to); }
    // keep seed nodes even if depth limiting leaves them without edges
    const seeds = new Set((options.seedDecisionIds ?? []).map((id) => `decision:${id}`));
    filteredNodes = filteredNodes.filter((n) => connected.has(n.id) || seeds.has(n.id));
  }

  filteredNodes.sort((a, b) => a.id.localeCompare(b.id));
  filteredEdges.sort((a, b) => a.id.localeCompare(b.id));

  return {
    nodes: filteredNodes,
    edges: filteredEdges,
    metadata: {
      generatedAt: new Date(0).toISOString(), // deterministic placeholder; callers may override
      nodeCount: filteredNodes.length,
      edgeCount: filteredEdges.length,
      depthLimit: options.depth,
      relationshipFilters: options.relationshipTypes,
      excludedIsolated: !includeIsolated,
    },
  };
}

function mkEdge(
  type: GraphEdge['type'],
  from: string,
  to: string,
  explanation: string,
  sourceEventIds: string[],
): GraphEdge {
  const [a, b] = type === 'references' ? [from, to] : [from, to].sort();
  return {
    id: `edge:${type}:${a}:${b}:${explanation}`,
    type,
    from: a,
    to: b,
    explanation,
    sourceEventIds: Array.from(new Set(sourceEventIds)).sort(),
  };
}

function dedupeEdges(edges: GraphEdge[]): GraphEdge[] {
  const seen = new Set<string>();
  const out: GraphEdge[] = [];
  for (const e of edges) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

function boundedNeighborhood(seeds: Set<string>, edges: GraphEdge[], depth?: number): Set<string> {
  const seen = new Set<string>(seeds);
  let frontier = new Set<string>(seeds);
  let hops = 0;
  const limit = depth ?? Number.POSITIVE_INFINITY;
  while (frontier.size > 0 && hops < limit) {
    const next = new Set<string>();
    for (const e of edges) {
      if (frontier.has(e.from) && !seen.has(e.to)) { seen.add(e.to); next.add(e.to); }
      if (frontier.has(e.to) && !seen.has(e.from)) { seen.add(e.from); next.add(e.from); }
    }
    frontier = next;
    hops++;
  }
  return seen;
}

export function getIsolatedNodeIds(graph: InvestigationGraph): string[] {
  const connected = new Set<string>();
  for (const e of graph.edges) { connected.add(e.from); connected.add(e.to); }
  return graph.nodes.filter((n) => !connected.has(n.id)).map((n) => n.id).sort();
}

export function getHighlyConnectedNodeIds(graph: InvestigationGraph, minDegree: number): string[] {
  const deg = new Map<string, number>();
  for (const n of graph.nodes) deg.set(n.id, 0);
  for (const e of graph.edges) {
    deg.set(e.from, (deg.get(e.from) ?? 0) + 1);
    deg.set(e.to, (deg.get(e.to) ?? 0) + 1);
  }
  return Array.from(deg.entries()).filter(([, d]) => d >= minDegree).map(([id]) => id).sort();
}
