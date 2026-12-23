import type { ProvenanceRegistryState } from './dataset-provenance';

export interface LineageGraphNode { id: string; kind: 'dataset' | 'transformation'; label: string; }
export interface LineageGraphEdge { from: string; to: string; kind: 'input' | 'output' | 'derived_from'; executionId?: string; }
export interface LineageGraph { nodes: LineageGraphNode[]; edges: LineageGraphEdge[]; }

export function buildLineageGraph(state: ProvenanceRegistryState): LineageGraph {
  const nodes: LineageGraphNode[] = [];
  const edges: LineageGraphEdge[] = [];
  for (const d of state.datasets) nodes.push({ id: `dataset:${d.datasetId}`, kind: 'dataset', label: d.datasetId });
  for (const ex of state.executions) {
    const tid = `tx:${ex.executionId}`;
    nodes.push({ id: tid, kind: 'transformation', label: `${ex.transformation.name}@${ex.transformation.version}` });
    for (const input of ex.inputDatasetIds) edges.push({ from: `dataset:${input}`, to: tid, kind: 'input', executionId: ex.executionId });
    edges.push({ from: tid, to: `dataset:${ex.outputDatasetId}`, kind: 'output', executionId: ex.executionId });
    for (const input of ex.inputDatasetIds) edges.push({ from: `dataset:${input}`, to: `dataset:${ex.outputDatasetId}`, kind: 'derived_from', executionId: ex.executionId });
  }
  return {
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => (a.from + a.to + a.kind).localeCompare(b.from + b.to + b.kind)),
  };
}

export function traverseUpstream(state: ProvenanceRegistryState, datasetId: string, maxDepth = 10): string[] {
  return boundedTraversal(state, datasetId, maxDepth, 'upstream');
}
export function traverseDownstream(state: ProvenanceRegistryState, datasetId: string, maxDepth = 10): string[] {
  return boundedTraversal(state, datasetId, maxDepth, 'downstream');
}

function boundedTraversal(state: ProvenanceRegistryState, start: string, maxDepth: number, dir: 'upstream' | 'downstream'): string[] {
  const visited = new Set<string>();
  const out: string[] = [];
  const q: Array<{ id: string; depth: number }> = [{ id: start, depth: 0 }];
  while (q.length > 0) {
    const cur = q.shift()!;
    if (cur.depth >= maxDepth) continue;
    const neighbors = state.relationships
      .filter((r) => (dir === 'upstream' ? r.childDatasetId === cur.id : r.parentDatasetId === cur.id))
      .map((r) => (dir === 'upstream' ? r.parentDatasetId : r.childDatasetId))
      .sort();
    for (const n of neighbors) {
      if (visited.has(n)) continue;
      visited.add(n);
      out.push(n);
      q.push({ id: n, depth: cur.depth + 1 });
    }
  }
  return out;
}

export function findOrphanedDatasets(state: ProvenanceRegistryState): string[] {
  const connected = new Set<string>();
  for (const r of state.relationships) { connected.add(r.parentDatasetId); connected.add(r.childDatasetId); }
  // a source with no children and no parents is orphaned only if isolated; datasets not connected and not source? simpler: no relationships
  return state.datasets.map((d) => d.datasetId).filter((id) => !connected.has(id)).sort();
}

export function detectCycles(state: ProvenanceRegistryState): string[][] {
  const adj = new Map<string, string[]>();
  for (const d of state.datasets) adj.set(d.datasetId, []);
  for (const r of state.relationships) {
    const arr = adj.get(r.parentDatasetId) ?? [];
    arr.push(r.childDatasetId);
    adj.set(r.parentDatasetId, arr);
  }
  const temp = new Set<string>();
  const perm = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const visit = (node: string) => {
    if (perm.has(node)) return;
    if (temp.has(node)) {
      const idx = stack.indexOf(node);
      cycles.push([...stack.slice(idx), node]);
      return;
    }
    temp.add(node);
    stack.push(node);
    for (const n of (adj.get(node) ?? []).sort()) visit(n);
    stack.pop();
    temp.delete(node);
    perm.add(node);
  };
  for (const node of [...adj.keys()].sort()) visit(node);
  return cycles;
}
