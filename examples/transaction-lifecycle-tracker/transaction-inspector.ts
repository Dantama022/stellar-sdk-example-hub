import { FeeBumpTransaction, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import {
  computeEnvelopeFingerprint,
  resolveNetworkId,
} from '../transaction-policy-engine/envelope-inspector';
import { TrackedTransactionMetadata } from './types';

export function inspectLifecycleTransaction(
  envelopeOrXdr: string | Transaction | FeeBumpTransaction,
  networkPassphrase: string,
): TrackedTransactionMetadata {
  const parsed =
    typeof envelopeOrXdr === 'string'
      ? TransactionBuilder.fromXDR(envelopeOrXdr, networkPassphrase)
      : envelopeOrXdr;

  const isFeeBump = parsed instanceof FeeBumpTransaction;
  const innerTx = isFeeBump ? parsed.innerTransaction : parsed;

  return {
    envelopeType: isFeeBump ? 'fee_bump' : 'transaction',
    transactionHash: parsed.hash().toString('hex'),
    envelopeFingerprint: computeEnvelopeFingerprint(parsed.toXDR(), networkPassphrase),
    networkPassphrase,
    networkId: resolveNetworkId(networkPassphrase),
    sourceAccount: isFeeBump ? parsed.feeSource : parsed.source,
    feeStroops: parsed.fee,
    operationTypes: innerTx.operations.map((op) => op.type),
    ...(innerTx.timeBounds
      ? {
          timeBounds: {
            minTime: String(innerTx.timeBounds.minTime),
            maxTime: String(innerTx.timeBounds.maxTime),
          },
        }
      : {}),
  };
}
