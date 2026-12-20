import { FundFlowGraph, GraphEdge, GraphNode, TransferRelationship } from './types';

const STROOPS = 10_000_000n;

function parseToStroops(amount: string): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    return 0n;
  }
  const [whole, frac = ''] = trimmed.split('.');
  return BigInt(whole) * STROOPS + BigInt(frac.padEnd(7, '0'));
}

function formatStroops(value: bigint): string {
  const whole = value / STROOPS;
  const frac = (value % STROOPS).toString().padStart(7, '0');
  return `${whole}.${frac}`;
}

export function detectCycles(edges: GraphEdge[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.source) ?? [];
    if (!list.includes(e.destination)) {
      list.push(e.destination);
    }
    adj.set(e.source, list);
  }

  const cycles: string[][] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function dfs(node: string, path: string[]): void {
    visiting.add(node);
    for (const next of adj.get(node) ?? []) {
      if (visiting.has(next)) {
        const idx = path.indexOf(next);
        if (idx >= 0) {
          cycles.push([...path.slice(idx), next]);
        }
      } else if (!visited.has(next)) {
        dfs(next, [...path, next]);
      }
    }
    visiting.delete(node);
    visited.add(node);
  }

  for (const node of adj.keys()) {
    if (!visited.has(node)) {
      dfs(node, [node]);
    }
  }

  return cycles;
}

export function buildFundFlowGraph(
  originAccount: string,
  relationships: TransferRelationship[],
  options: { maxNodes?: number; assetFilter?: string; operationTypeFilter?: string } = {},
): FundFlowGraph {
  const coverageWarnings: string[] = [];
  const filtered = relationships.filter((r) => {
    if (options.assetFilter && r.assetCanonical !== options.assetFilter) {
      return false;
    }
    if (options.operationTypeFilter && r.operationType !== options.operationTypeFilter) {
      return false;
    }
    return true;
  });

  const edgeMap = new Map<
    string,
    {
      source: string;
      destination: string;
      assetCanonical: string;
      transferCount: number;
      amountStroops: bigint;
      transactionHashes: Set<string>;
      operationTypes: Set<string>;
    }
  >();

  const nodeMap = new Map<string, GraphNode>();
  nodeMap.set(originAccount, {
    accountId: originAccount,
    isOrigin: true,
    depth: 0,
    discoveryPath: [originAccount],
    inDegree: 0,
    outDegree: 0,
  });

  const maxNodes = options.maxNodes ?? 200;
  for (const rel of filtered) {
    if (!nodeMap.has(rel.source)) {
      if (nodeMap.size >= maxNodes) {
        coverageWarnings.push(`Node limit (${maxNodes}) reached; graph coverage is partial.`);
        continue;
      }
      nodeMap.set(rel.source, {
        accountId: rel.source,
        isOrigin: false,
        depth: 1,
        discoveryPath: [originAccount, rel.source],
        inDegree: 0,
        outDegree: 0,
      });
    }
    if (!nodeMap.has(rel.destination)) {
      if (nodeMap.size >= maxNodes) {
        coverageWarnings.push(`Node limit (${maxNodes}) reached; graph coverage is partial.`);
        continue;
      }
      nodeMap.set(rel.destination, {
        accountId: rel.destination,
        isOrigin: false,
        depth: 1,
        discoveryPath: [originAccount, rel.destination],
        inDegree: 0,
        outDegree: 0,
      });
    }

    const edgeKey = `${rel.source}->${rel.destination}::${rel.assetCanonical}`;
    const existing = edgeMap.get(edgeKey);
    const amountStroops = parseToStroops(rel.amount);
    if (existing) {
      existing.transferCount += 1;
      existing.amountStroops += amountStroops;
      existing.transactionHashes.add(rel.transactionHash);
      existing.operationTypes.add(rel.operationType);
    } else {
      edgeMap.set(edgeKey, {
        source: rel.source,
        destination: rel.destination,
        assetCanonical: rel.assetCanonical,
        transferCount: 1,
        amountStroops,
        transactionHashes: new Set([rel.transactionHash]),
        operationTypes: new Set([rel.operationType]),
      });
    }
  }

  const edges: GraphEdge[] = Array.from(edgeMap.entries()).map(([id, e]) => {
    const srcNode = nodeMap.get(e.source);
    const dstNode = nodeMap.get(e.destination);
    if (srcNode) {
      srcNode.outDegree += 1;
    }
    if (dstNode) {
      dstNode.inDegree += 1;
    }
    return {
      id,
      source: e.source,
      destination: e.destination,
      assetCanonical: e.assetCanonical,
      transferCount: e.transferCount,
      totalAmount: formatStroops(e.amountStroops),
      transactionHashes: Array.from(e.transactionHashes).sort(),
      operationTypes: Array.from(e.operationTypes).sort(),
    };
  });

  return {
    originAccount,
    nodes: Array.from(nodeMap.values()),
    edges,
    evidence: filtered,
    cycles: detectCycles(edges),
    coverageWarnings: Array.from(new Set(coverageWarnings)),
  };
}
