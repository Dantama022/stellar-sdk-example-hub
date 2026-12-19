import { getJson, JsonFetcher } from '../../../_shared/horizon';

export async function replacementFee(innerFee: bigint, operations: number, maxTotal: bigint, fetcher: JsonFetcher = fetch) {
  if (!Number.isInteger(operations) || operations < 1 || operations > 100 || innerFee <= 0n || maxTotal <= 0n) throw new Error('Invalid fee policy');
  const stats = await getJson<{ last_ledger_base_fee: string; max_fee: { p95: string } }>('testnet', '/fee_stats', fetcher);
  if (![stats.last_ledger_base_fee, stats.max_fee?.p95].every(v => typeof v === 'string' && /^[1-9]\d*$/.test(v))) throw new Error('Malformed fee statistics');
  const n = BigInt(operations);
  const queueReplacement = (innerFee * 10n + n - 1n) / n;
  const baseFee = [queueReplacement, BigInt(stats.last_ledger_base_fee), BigInt(stats.max_fee.p95)].reduce((a, b) => a > b ? a : b);
  const total = baseFee * (n + 1n);
  if (total > maxTotal || total > 9223372036854775807n) throw new Error('Required replacement fee exceeds configured cap');
  return { baseFee, total, observedAt: new Date().toISOString() };
}
