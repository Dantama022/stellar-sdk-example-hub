import { Horizon } from '@stellar/stellar-sdk';
import { NetworkObservationSource } from './types';

/**
 * Read-only Horizon lookups. Pass one server per network, for example
 * `{ testnet: new Horizon.Server('https://horizon-testnet.stellar.org') }`.
 */
export function horizonObservationSource(
  servers: Record<string, Pick<Horizon.Server, 'transactions'>>,
): NetworkObservationSource {
  return {
    async lookupTransaction(network, hash) {
      const server = servers[network];
      if (!server) return { status: 'unavailable' };
      try {
        const tx = await server.transactions().transaction(hash).call();
        return {
          status: 'found',
          sourceAccount: tx.source_account,
          successful: tx.successful,
          ledger: tx.ledger_attr,
        };
      } catch (error) {
        const status = (error as { response?: { status?: number } }).response?.status;
        return { status: status === 404 ? 'not_found' : 'unavailable' };
      }
    },
  };
}
