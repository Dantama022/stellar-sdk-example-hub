import { formatStroopsToDecimal, parseDecimalToStroops } from './balance-reconciler';
import { ObservedHolding, SnapshotComparisonResult, SnapshotDiffEntry } from './types';

export function compareBalanceSnapshots(
  fromTimestamp: string,
  fromHoldings: ObservedHolding[],
  toTimestamp: string,
  toHoldings: ObservedHolding[],
): SnapshotComparisonResult {
  const beforeMap = new Map(fromHoldings.map((h) => [`${h.accountId}::${h.assetCanonical}`, h.balance]));
  const afterMap = new Map(toHoldings.map((h) => [`${h.accountId}::${h.assetCanonical}`, h.balance]));
  const allKeys = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()])).sort();

  const entries: SnapshotDiffEntry[] = [];
  for (const key of allKeys) {
    const [accountId, assetCanonical] = key.split('::');
    const before = beforeMap.get(key) ?? null;
    const after = afterMap.get(key) ?? null;

    if (before === null && after !== null) {
      entries.push({
        accountId,
        assetCanonical,
        beforeAmount: null,
        afterAmount: after,
        delta: formatStroopsToDecimal(parseDecimalToStroops(after)),
        changeType: 'added',
      });
    } else if (before !== null && after === null) {
      entries.push({
        accountId,
        assetCanonical,
        beforeAmount: before,
        afterAmount: null,
        delta: formatStroopsToDecimal(-parseDecimalToStroops(before)),
        changeType: 'removed',
      });
    } else if (before !== null && after !== null) {
      const diff = parseDecimalToStroops(after) - parseDecimalToStroops(before);
      if (diff !== 0n) {
        entries.push({
          accountId,
          assetCanonical,
          beforeAmount: before,
          afterAmount: after,
          delta: formatStroopsToDecimal(diff),
          changeType: 'changed',
        });
      }
    }
  }

  return { fromTimestamp, toTimestamp, entries };
}
