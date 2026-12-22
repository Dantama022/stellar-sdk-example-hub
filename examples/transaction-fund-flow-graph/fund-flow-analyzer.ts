import { FundFlowSummary, TransferRelationship } from './types';

export function analyzeAccountFundFlow(
  accountId: string,
  relationships: TransferRelationship[],
): FundFlowSummary {
  const incomingTotals = new Map<string, number>();
  const outgoingTotals = new Map<string, number>();
  const counterpartyCounts = new Map<string, number>();

  for (const r of relationships) {
    const amount = Number(r.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      continue;
    }
    if (r.destination === accountId) {
      incomingTotals.set(r.assetCanonical, (incomingTotals.get(r.assetCanonical) ?? 0) + amount);
      if (r.source !== accountId) {
        counterpartyCounts.set(r.source, (counterpartyCounts.get(r.source) ?? 0) + 1);
      }
    }
    if (r.source === accountId) {
      outgoingTotals.set(r.assetCanonical, (outgoingTotals.get(r.assetCanonical) ?? 0) + amount);
      if (r.destination !== accountId) {
        counterpartyCounts.set(r.destination, (counterpartyCounts.get(r.destination) ?? 0) + 1);
      }
    }
  }

  const incomingByAsset: Record<string, string> = {};
  for (const [asset, total] of incomingTotals.entries()) {
    incomingByAsset[asset] = total.toFixed(7);
  }
  const outgoingByAsset: Record<string, string> = {};
  for (const [asset, total] of outgoingTotals.entries()) {
    outgoingByAsset[asset] = total.toFixed(7);
  }

  const mostFrequentCounterparties = Array.from(counterpartyCounts.entries())
    .map(([id, count]) => ({ accountId: id, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const largestTransfers = relationships
    .filter((r) => r.source === accountId || r.destination === accountId)
    .slice()
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, 10);

  return {
    accountId,
    incomingByAsset,
    outgoingByAsset,
    uniqueCounterparties: counterpartyCounts.size,
    mostFrequentCounterparties,
    largestTransfers,
  };
}
