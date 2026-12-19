import { horizonOrigin, JsonFetcher } from '../../../_shared/horizon';

export type Status = { state: 'succeeded' | 'failed' | 'unknown' | 'temporary_error' | 'pending'; detail?: string };
export async function transactionStatus(hash: string, fetcher: JsonFetcher = fetch): Promise<Status> {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid transaction hash');
  try {
    const response = await fetcher(`${horizonOrigin('testnet')}/transactions/${hash}`);
    if (response.status === 404) return { state: 'unknown', detail: 'Missing record does not prove failure or absence from the queue' };
    if (!response.ok) return { state: 'temporary_error', detail: `HTTP ${response.status}` };
    const value = await response.json() as { successful?: boolean };
    if (typeof value.successful !== 'boolean') return { state: 'temporary_error', detail: 'Malformed transaction response' };
    return { state: value.successful ? 'succeeded' : 'failed' };
  } catch { return { state: 'temporary_error', detail: 'Lookup unavailable; do not infer submission failure' }; }
}
/** Horizon cannot observe its pending queue. Only use a trusted RPC sendTransaction PENDING result. */
export function pendingStatus(): Status { return { state: 'pending', detail: 'Trusted submission response reported pending; not ledger inclusion' }; }
