import { TransferRelationship } from './types';

export interface TraversalResult {
  visitedAccounts: string[];
  depths: Record<string, number>;
  paths: Record<string, string[]>;
  truncated: boolean;
}

export function traverseTransferGraph(
  originAccount: string,
  relationships: TransferRelationship[],
  options: { maxDepth?: number; maxNodes?: number } = {},
): TraversalResult {
  const maxDepth = options.maxDepth ?? 2;
  const maxNodes = options.maxNodes ?? 50;

  const adj = new Map<string, string[]>();
  for (const r of relationships) {
    const list = adj.get(r.source) ?? [];
    if (!list.includes(r.destination)) {
      list.push(r.destination);
    }
    adj.set(r.source, list);
  }

  const visited = new Set<string>([originAccount]);
  const depths: Record<string, number> = { [originAccount]: 0 };
  const paths: Record<string, string[]> = { [originAccount]: [originAccount] };
  const queue: string[] = [originAccount];
  let truncated = false;

  while (queue.length > 0) {
    const current = queue.shift() as string;
    const currentDepth = depths[current];
    if (currentDepth >= maxDepth) {
      continue;
    }
    for (const next of adj.get(current) ?? []) {
      if (visited.has(next)) {
        continue;
      }
      if (visited.size >= maxNodes) {
        truncated = true;
        return { visitedAccounts: Array.from(visited), depths, paths, truncated };
      }
      visited.add(next);
      depths[next] = currentDepth + 1;
      paths[next] = [...paths[current], next];
      queue.push(next);
    }
  }

  return { visitedAccounts: Array.from(visited), depths, paths, truncated };
}
