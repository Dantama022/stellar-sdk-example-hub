import { formatStroopsToDecimal, parseDecimalToStroops } from './balance-reconciler';
import { AccountCollectionEntry, PortfolioAssetSummary } from './types';

export function buildPortfolioSummary(
  collections: AccountCollectionEntry[],
): PortfolioAssetSummary[] {
  const byAsset = new Map<
    string,
    { totalStroops: bigint; distribution: Array<{ accountId: string; balance: string }> }
  >();

  for (const col of collections) {
    if (col.status !== 'ok') {
      continue;
    }
    for (const h of col.holdings) {
      const qty = parseDecimalToStroops(h.balance);
      const bucket = byAsset.get(h.assetCanonical) ?? { totalStroops: 0n, distribution: [] };
      bucket.totalStroops += qty;
      bucket.distribution.push({ accountId: col.accountId, balance: h.balance });
      byAsset.set(h.assetCanonical, bucket);
    }
  }

  return Array.from(byAsset.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([assetCanonical, bucket]) => ({
      assetCanonical,
      totalObservedAmount: formatStroopsToDecimal(bucket.totalStroops),
      accountCount: bucket.distribution.length,
      distribution: bucket.distribution.sort((a, b) => a.accountId.localeCompare(b.accountId)),
    }));
}
