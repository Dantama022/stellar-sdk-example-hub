import { GraphOperationRecord } from './types';

export function deduplicateOperations(records: GraphOperationRecord[]): {
  operations: GraphOperationRecord[];
  duplicatesRemoved: number;
} {
  const seen = new Set<string>();
  const operations: GraphOperationRecord[] = [];
  let duplicatesRemoved = 0;

  for (const r of records) {
    const key = r.id || `${r.transactionHash}:${r.type}:${r.from ?? ''}:${r.to ?? ''}:${r.amount ?? ''}`;
    if (seen.has(key)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(key);
    operations.push(r);
  }

  return { operations, duplicatesRemoved };
}
