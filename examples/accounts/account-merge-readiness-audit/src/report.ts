import { JsonFetcher, parseUnits, units, validateAccount } from '../../../_shared/horizon';
import { inspect, ledger, native, Snapshot } from '../../../_shared/execution';

const MAX_BALANCE = 9223372036854775807n;
export type Readiness = 'ready' | 'requires_review' | 'blocked' | 'inspection_failed';
export interface MergeReport {
  sourceAccount: string; destinationAccount: string; network: 'testnet'; status: Readiness;
  source?: Snapshot; destination?: Snapshot;
  transferableXlmEstimate?: string; destinationXlmEstimate?: string; feeStroops: string;
  assets: Array<{ type: string; asset: string; balance: string; nonzero: boolean; automatic: boolean; action: string }>;
  dependencies: string[]; blockers: string[]; warnings: string[];
}
export async function auditMerge(source: string, destination: string, fee: bigint, fetcher: JsonFetcher = fetch): Promise<MergeReport> {
  const report: MergeReport = { sourceAccount: source, destinationAccount: destination, network: 'testnet', status: 'inspection_failed', feeStroops: fee.toString(), assets: [], dependencies: [], blockers: [], warnings: [] };
  try {
    validateAccount(source); validateAccount(destination);
    if (source === destination) report.blockers.push('Source and destination must differ');
    if (fee <= 0n || fee > MAX_BALANCE) report.blockers.push('Fee must be positive signed 64-bit stroops');
    if (report.blockers.length) { report.status = 'blocked'; return report; }
    const [s, d, current] = await Promise.all([inspect(source, fetcher), inspect(destination, fetcher), ledger(fetcher)]);
    report.source = s; report.destination = d;
    const a = s.account;
    const signers = a.signers.filter(signer => signer.key !== source);
    const nonSignerEntries = a.subentry_count - signers.length;
    if (nonSignerEntries < 0) throw new Error('Inconsistent subentry/signature counts');
    if (nonSignerEntries > 0) report.blockers.push('Non-signer subentries must be removed (trustlines, offers, data or other entries)');
    if (s.offers.length) report.blockers.push('Outstanding offers must be cancelled');
    if (a.flags.auth_immutable) report.blockers.push('AUTH_IMMUTABLE prevents account merge');
    if (a.num_sponsoring > 0) report.blockers.push('Source still sponsors ledger entries');
    // Allow for the source sequence increment in the single-operation transaction.
    if (BigInt(a.sequence) + 1n >= (BigInt(current.sequence) << 32n)) report.blockers.push('Sequence too high for merge at inspected ledger');
    if (fee < BigInt(current.base_fee_in_stroops)) report.blockers.push('Fee below current minimum');
    for (const balance of a.balances) {
      const automatic = balance.asset_type === 'native';
      report.assets.push({ type: balance.asset_type, asset: automatic ? 'XLM' : balance.liquidity_pool_id ?? `${balance.asset_code}:${balance.asset_issuer}`, balance: balance.balance, nonzero: parseUnits(balance.balance) > 0n, automatic, action: automatic ? 'Remaining XLM transfers after fees' : 'Handle balance separately, then remove trustline; merge does not transfer it' });
      if (!automatic) report.blockers.push(`Trustline remains: ${balance.liquidity_pool_id ?? balance.asset_code}`);
    }
    report.dependencies.push(`Offers: ${s.offers.length}`, `Data entries: ${Object.keys(a.data).length}`, `Additional signers: ${signers.length}`, `Sponsoring: ${a.num_sponsoring}; sponsored: ${a.num_sponsored}`);
    if (signers.length) report.warnings.push('Additional signers lose access when source is deleted; high-threshold authorization is required');
    if (a.sponsor || a.num_sponsored) report.warnings.push('Existing sponsorship is released on deletion; review sponsor and application dependencies');
    const amount = native(a).balance - fee;
    const target = native(d.account);
    if (amount < 0n) report.blockers.push('Source cannot cover transaction fee');
    if (target.balance + amount + target.buying > MAX_BALANCE) report.blockers.push('Destination balance plus buying liabilities would overflow');
    report.transferableXlmEstimate = units(amount > 0n ? amount : 0n);
    report.destinationXlmEstimate = units(target.balance + (amount > 0n ? amount : 0n));
    report.warnings.push('Ledger snapshot only: balances, fees, sequence and dependencies may change before submission', 'Review issued assets, claimable balances and applications referencing this address; Horizon account data cannot discover every external dependency');
    report.status = report.blockers.length ? 'blocked' : 'requires_review';
  } catch (error) { report.warnings.push(String(error)); report.status = 'inspection_failed'; }
  return report;
}

/** Explicit application review is needed even when all observable protocol checks pass. */
export function acknowledgeDependencies(report: MergeReport): MergeReport {
  if (report.status !== 'requires_review' || report.blockers.length || !report.source || !report.destination) throw new Error('Audit is not eligible for review approval');
  return { ...report, status: 'ready' };
}
