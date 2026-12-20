import { CounterpartyExposureEntry, PaymentRecord } from './types';

export function analyzeCounterpartyConcentration(
  accountId: string,
  payments: PaymentRecord[],
): CounterpartyExposureEntry[] {
  const byPeer = new Map<
    string,
    { count: number; volumeByAsset: Map<string, number> }
  >();
  const totalVolumeByAsset = new Map<string, number>();
  let totalTxCount = 0;

  for (const p of payments) {
    const peer = p.from === accountId ? p.to : p.to === accountId ? p.from : undefined;
    if (!peer || peer === accountId) {
      continue;
    }
    const amt = Number(p.amount);
    if (!Number.isFinite(amt) || amt < 0) {
      continue;
    }

    totalTxCount += 1;
    const entry = byPeer.get(peer) ?? { count: 0, volumeByAsset: new Map<string, number>() };
    entry.count += 1;
    entry.volumeByAsset.set(
      p.assetCanonical,
      (entry.volumeByAsset.get(p.assetCanonical) ?? 0) + amt,
    );
    byPeer.set(peer, entry);

    totalVolumeByAsset.set(
      p.assetCanonical,
      (totalVolumeByAsset.get(p.assetCanonical) ?? 0) + amt,
    );
  }

  return Array.from(byPeer.entries())
    .map(([counterparty, info]) => {
      const volumeByAsset: Record<string, string> = {};
      const volumeShareByAssetPct: Record<string, number> = {};
      for (const [asset, vol] of info.volumeByAsset.entries()) {
        volumeByAsset[asset] = vol.toFixed(7);
        const total = totalVolumeByAsset.get(asset) ?? 0;
        volumeShareByAssetPct[asset] = total > 0 ? Number(((vol / total) * 100).toFixed(2)) : 0;
      }
      return {
        counterparty,
        transactionCount: info.count,
        transactionCountSharePct:
          totalTxCount > 0 ? Number(((info.count / totalTxCount) * 100).toFixed(2)) : 0,
        volumeByAsset,
        volumeShareByAssetPct,
      };
    })
    .sort((a, b) => b.transactionCountSharePct - a.transactionCountSharePct);
}
