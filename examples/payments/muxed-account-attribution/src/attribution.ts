import { parseUnits } from '../../../_shared/horizon';
import { parseAddress } from './address';

export interface PaymentRecord {
  type: string; id: string; transaction_hash: string; transaction_successful: boolean;
  to: string; to_muxed?: string; to_muxed_id?: string;
  asset_type: string; asset_code?: string; asset_issuer?: string; amount: string;
  created_at?: string; ledger?: number;
}
export function attribute(record: PaymentRecord) {
  if (record.type !== 'payment' || record.transaction_successful !== true || !/^\d+$/.test(record.id) || !/^[a-f0-9]{64}$/.test(record.transaction_hash)) {
    throw new Error('Expected a successful Horizon payment operation');
  }
  const destination = parseAddress(record.to_muxed ?? record.to);
  if (destination.underlying !== parseAddress(record.to).underlying ||
      (record.to_muxed_id !== undefined && record.to_muxed_id !== destination.muxedId)) throw new Error('Inconsistent muxed fields');
  if (record.to_muxed_id !== undefined && !record.to_muxed) throw new Error('Missing original muxed destination');
  if (parseUnits(record.amount) <= 0n) throw new Error('Invalid payment amount');
  const asset = record.asset_type === 'native' ? 'XLM' : `${record.asset_code}:${record.asset_issuer}`;
  if (record.asset_type !== 'native' && (!record.asset_code || !record.asset_issuer)) throw new Error('Incomplete asset');
  return { ...destination, asset, amount: record.amount, transactionHash: record.transaction_hash, operationId: record.id, ledger: record.ledger, timestamp: record.created_at };
}
