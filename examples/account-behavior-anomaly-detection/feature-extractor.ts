import { AssetStats, BehaviorFeatures, HistoricalTransaction } from './types';

const CONFIG_OP_TYPES = new Set([
  'setOptions',
  'manageData',
  'accountMerge',
  'changeTrust',
  'allowTrust',
  'setTrustLineFlags',
]);

function formatFixed(value: number): string {
  return value.toFixed(7);
}

export function extractBehaviorFeatures(
  accountId: string,
  transactions: HistoricalTransaction[],
): BehaviorFeatures {
  const operationTypeCounts: Record<string, number> = {};
  const counterpartyCounts: Record<string, number> = {};
  const assetBuckets = new Map<
    string,
    { values: number[]; inflow: number; outflow: number }
  >();
  let configChangeCount = 0;
  let excludedRecords = 0;

  let minTimeMs: number | null = null;
  let maxTimeMs: number | null = null;

  for (const tx of transactions) {
    const ms = Date.parse(tx.createdAt);
    if (Number.isNaN(ms)) {
      excludedRecords += 1;
      continue;
    }
    minTimeMs = minTimeMs === null ? ms : Math.min(minTimeMs, ms);
    maxTimeMs = maxTimeMs === null ? ms : Math.max(maxTimeMs, ms);

    for (const op of tx.operations) {
      operationTypeCounts[op.type] = (operationTypeCounts[op.type] ?? 0) + 1;
      if (CONFIG_OP_TYPES.has(op.type)) {
        configChangeCount += 1;
      }

      const counterparty =
        op.from === accountId ? op.to : op.to === accountId ? op.from : undefined;
      if (counterparty && counterparty !== accountId) {
        counterpartyCounts[counterparty] = (counterpartyCounts[counterparty] ?? 0) + 1;
      }

      if (op.assetCanonical && op.amount !== undefined) {
        const parsedAmount = Number(op.amount);
        if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
          excludedRecords += 1;
          continue;
        }
        const bucket = assetBuckets.get(op.assetCanonical) ?? {
          values: [],
          inflow: 0,
          outflow: 0,
        };
        bucket.values.push(parsedAmount);
        if (op.to === accountId) {
          bucket.inflow += parsedAmount;
        }
        if (op.from === accountId) {
          bucket.outflow += parsedAmount;
        }
        assetBuckets.set(op.assetCanonical, bucket);
      }
    }
  }

  const assetStats: Record<string, AssetStats> = {};
  for (const [assetCanonical, bucket] of assetBuckets.entries()) {
    const count = bucket.values.length;
    const sum = bucket.values.reduce((acc, v) => acc + v, 0);
    const mean = count > 0 ? sum / count : 0;
    const variance =
      count > 0
        ? bucket.values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / count
        : 0;
    const min = count > 0 ? Math.min(...bucket.values) : 0;
    const max = count > 0 ? Math.max(...bucket.values) : 0;

    assetStats[assetCanonical] = {
      assetCanonical,
      count,
      inflowTotal: formatFixed(bucket.inflow),
      outflowTotal: formatFixed(bucket.outflow),
      meanAmount: formatFixed(mean),
      stdDevAmount: formatFixed(Math.sqrt(variance)),
      minAmount: formatFixed(min),
      maxAmount: formatFixed(max),
    };
  }

  const spanDays =
    minTimeMs !== null && maxTimeMs !== null
      ? Math.max(1, (maxTimeMs - minTimeMs) / (1000 * 60 * 60 * 24))
      : 1;

  return {
    transactionCount: transactions.length,
    transactionsPerDay: Number((transactions.length / spanDays).toFixed(4)),
    operationTypeCounts,
    assetStats,
    counterpartyCounts,
    configChangeCount,
    periodStart: minTimeMs !== null ? new Date(minTimeMs).toISOString() : null,
    periodEnd: maxTimeMs !== null ? new Date(maxTimeMs).toISOString() : null,
    excludedRecords,
  };
}
