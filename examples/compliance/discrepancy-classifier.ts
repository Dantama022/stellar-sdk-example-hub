import { DiscrepancyRecord } from './source-comparison';

export function classifySeverity(discrepancy: DiscrepancyRecord): DiscrepancyRecord {
  // Normalize severity based on category/blocking. Mutates a copy.
  const copy = { ...discrepancy };
  if (copy.blocking) {
    copy.severity = 'high';
  } else if (copy.category === 'duplicate_evidence') {
    copy.severity = 'low';
  } else if (copy.severity === undefined) {
    copy.severity = 'medium';
  }
  return copy;
}

export function summarizeDiscrepancies(discrepancies: DiscrepancyRecord[]) {
  const byCategory: Record<string, number> = {};
  let blocking = 0;
  for (const d of discrepancies) {
    byCategory[d.category] = (byCategory[d.category] || 0) + 1;
    if (d.blocking) blocking++;
  }
  return {
    total: discrepancies.length,
    blocking,
    byCategory,
  };
}

export function hasBlockingDiscrepancy(discrepancies: DiscrepancyRecord[]): boolean {
  return discrepancies.some((d) => d.blocking);
}
