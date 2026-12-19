import { attribute, PaymentRecord } from './attribution';
import { parseAddress } from './address';

export function mappingKey(account: string, id: string) {
  if (parseAddress(account).kind !== 'regular' || !/^(0|[1-9]\d*)$/.test(id) || BigInt(id) > 18446744073709551615n) throw new Error('Invalid identifier mapping');
  return `${account}:${id}`;
}
/** Store attribution and deduplication atomically with business effects in production. */
export function reconcile(record: PaymentRecord, mappings: ReadonlyMap<string, string>, seen: Set<string>) {
  const payment = attribute(record);
  const key = `${payment.transactionHash}:${payment.operationId}`;
  if (seen.has(key)) return { status: 'duplicate' as const, payment };
  const reference = payment.muxedId === undefined ? undefined : mappings.get(mappingKey(payment.underlying, payment.muxedId));
  if (reference !== undefined && !reference.trim()) throw new Error('Empty internal reference');
  seen.add(key);
  return { status: reference ? 'matched' as const : 'unmapped' as const, reference, payment };
}
