import { FeeBumpTransaction, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import {
  computeEnvelopeFingerprint,
  resolveNetworkId,
} from '../transaction-policy-engine/envelope-inspector';
import { AccountAuthConfig, InspectedAuthTransaction } from './types';

function inferThresholdLevel(operationTypes: string[]): 'low' | 'med' | 'high' {
  const highOps = new Set(['setOptions', 'accountMerge']);
  const lowOps = new Set(['allowTrust', 'bumpSequence', 'setTrustLineFlags']);
  if (operationTypes.some((op) => highOps.has(op))) {
    return 'high';
  }
  if (operationTypes.length > 0 && operationTypes.every((op) => lowOps.has(op))) {
    return 'low';
  }
  return 'med';
}

export function inspectTransactionForAuthorization(
  envelopeOrXdr: string | Transaction | FeeBumpTransaction,
  networkPassphrase: string,
  accountAuth?: AccountAuthConfig,
): InspectedAuthTransaction {
  const parsed =
    typeof envelopeOrXdr === 'string'
      ? TransactionBuilder.fromXDR(envelopeOrXdr, networkPassphrase)
      : envelopeOrXdr;

  const envelopeXdr = parsed.toXDR();
  const isFeeBump = parsed instanceof FeeBumpTransaction;
  const operations = isFeeBump ? parsed.innerTransaction.operations : parsed.operations;
  const operationTypes = operations.map((op) => op.type);
  const requiredThresholdLevel = inferThresholdLevel(operationTypes);
  const requiredWeight = accountAuth ? accountAuth.thresholds[requiredThresholdLevel] : null;

  return {
    envelopeType: isFeeBump ? 'fee_bump' : 'transaction',
    transactionHash: parsed.hash().toString('hex'),
    envelopeFingerprint: computeEnvelopeFingerprint(envelopeXdr, networkPassphrase),
    networkPassphrase,
    networkId: resolveNetworkId(networkPassphrase),
    sourceAccount: isFeeBump ? parsed.feeSource : parsed.source,
    feeStroops: parsed.fee,
    operationTypes,
    requiredThresholdLevel,
    requiredWeight,
    availableSigners: accountAuth ? accountAuth.signers : [],
    envelopeXdr,
  };
}
