import { createHash } from 'crypto';
import {
  Asset,
  FeeBumpTransaction,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { AssetIdentity, InspectedEnvelope, InspectedOperation, NetworkId } from './types';

export class EnvelopeInspectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvelopeInspectionError';
  }
}

export function resolveNetworkId(networkPassphrase: string): NetworkId {
  if (networkPassphrase === Networks.PUBLIC) {
    return 'public';
  }
  if (networkPassphrase === Networks.TESTNET) {
    return 'testnet';
  }
  if (networkPassphrase === Networks.FUTURENET) {
    return 'futurenet';
  }
  if (networkPassphrase === Networks.STANDALONE) {
    return 'standalone';
  }
  return `custom:${createHash('sha256').update(networkPassphrase).digest('hex').slice(0, 12)}`;
}

export function toAssetIdentity(asset: Asset): AssetIdentity {
  if (asset.isNative()) {
    return {
      type: 'native',
      code: 'XLM',
      canonical: 'native',
    };
  }
  const code = asset.getCode();
  const issuer = asset.getIssuer();
  return {
    type: code.length <= 4 ? 'credit_alphanum4' : 'credit_alphanum12',
    code,
    issuer,
    canonical: `${code}:${issuer}`,
  };
}

function inspectOperation(op: Operation, index: number): InspectedOperation {
  const base: InspectedOperation = {
    index,
    type: op.type,
    source: op.source,
    rawSummary: { type: op.type },
  };

  if (op.type === 'payment') {
    const asset = toAssetIdentity(op.asset);
    return {
      ...base,
      destination: op.destination,
      asset,
      amount: op.amount,
      rawSummary: {
        type: op.type,
        destination: op.destination,
        asset: asset.canonical,
        amount: op.amount,
      },
    };
  }

  if (op.type === 'createAccount') {
    const nativeAsset: AssetIdentity = { type: 'native', code: 'XLM', canonical: 'native' };
    return {
      ...base,
      destination: op.destination,
      asset: nativeAsset,
      amount: op.startingBalance,
      rawSummary: {
        type: op.type,
        destination: op.destination,
        asset: nativeAsset.canonical,
        startingBalance: op.startingBalance,
      },
    };
  }

  if (op.type === 'pathPaymentStrictSend' || op.type === 'pathPaymentStrictReceive') {
    const destAsset = toAssetIdentity(op.destAsset);
    const sendAsset = toAssetIdentity(op.sendAsset);
    return {
      ...base,
      destination: op.destination,
      asset: destAsset,
      amount: op.type === 'pathPaymentStrictSend' ? op.sendAmount : op.destAmount,
      rawSummary: {
        type: op.type,
        destination: op.destination,
        sendAsset: sendAsset.canonical,
        destAsset: destAsset.canonical,
      },
    };
  }

  if (op.type === 'changeTrust') {
    const line = op.line;
    if (line instanceof Asset) {
      const asset = toAssetIdentity(line);
      return {
        ...base,
        asset,
        rawSummary: { type: op.type, asset: asset.canonical, limit: op.limit },
      };
    }
  }

  return base;
}

/**
 * Generates a deterministic SHA-256 fingerprint of the canonical envelope XDR and network.
 * This never mutates, signs, or submits the transaction.
 */
export function computeEnvelopeFingerprint(xdrBase64: string, networkPassphrase: string): string {
  return createHash('sha256').update(`${networkPassphrase}::${xdrBase64}`).digest('hex');
}

export function inspectTransactionEnvelope(
  envelopeOrXdr: string | Transaction | FeeBumpTransaction,
  networkPassphrase: string,
): InspectedEnvelope {
  if (!networkPassphrase || typeof networkPassphrase !== 'string') {
    throw new EnvelopeInspectionError('A non-empty network passphrase is required.');
  }

  let parsed: Transaction | FeeBumpTransaction;
  try {
    if (typeof envelopeOrXdr === 'string') {
      if (!envelopeOrXdr.trim()) {
        throw new Error('Envelope XDR string is empty');
      }
      parsed = TransactionBuilder.fromXDR(envelopeOrXdr, networkPassphrase);
    } else if (
      envelopeOrXdr instanceof Transaction ||
      envelopeOrXdr instanceof FeeBumpTransaction
    ) {
      parsed = envelopeOrXdr;
    } else {
      throw new Error('Unsupported transaction representation');
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new EnvelopeInspectionError(`Malformed or unsupported transaction envelope: ${message}`);
  }

  const envelopeXdr = parsed.toXDR();
  const networkId = resolveNetworkId(networkPassphrase);
  const envelopeFingerprint = computeEnvelopeFingerprint(envelopeXdr, networkPassphrase);
  const signatureHints = parsed.signatures.map((sig) => sig.hint().toString('hex'));

  if (parsed instanceof FeeBumpTransaction) {
    const inner = parsed.innerTransaction;
    return {
      envelopeType: 'fee_bump',
      envelopeHash: parsed.hash().toString('hex'),
      envelopeFingerprint,
      networkPassphrase,
      networkId,
      sourceAccount: parsed.feeSource,
      feeStroops: parsed.fee,
      timeBounds: inner.timeBounds
        ? {
            minTime: String(inner.timeBounds.minTime),
            maxTime: String(inner.timeBounds.maxTime),
          }
        : undefined,
      signatureCount: parsed.signatures.length,
      signatureHints,
      operations: inner.operations.map((op, idx) => inspectOperation(op, idx)),
      innerTransaction: {
        envelopeHash: inner.hash().toString('hex'),
        sourceAccount: inner.source,
        feeStroops: inner.fee,
        signatureCount: inner.signatures.length,
      },
      signaturesVerified: false,
    };
  }

  return {
    envelopeType: 'transaction',
    envelopeHash: parsed.hash().toString('hex'),
    envelopeFingerprint,
    networkPassphrase,
    networkId,
    sourceAccount: parsed.source,
    feeStroops: parsed.fee,
    sequence: parsed.sequence,
    timeBounds: parsed.timeBounds
      ? {
          minTime: String(parsed.timeBounds.minTime),
          maxTime: String(parsed.timeBounds.maxTime),
        }
      : undefined,
    signatureCount: parsed.signatures.length,
    signatureHints,
    operations: parsed.operations.map((op, idx) => inspectOperation(op, idx)),
    signaturesVerified: false,
  };
}
