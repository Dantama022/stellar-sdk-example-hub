import { Keypair, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { computeEnvelopeFingerprint } from '../transaction-policy-engine/envelope-inspector';
import {
  AccountAuthConfig,
  SignatureValidationItem,
  SignatureValidationSummary,
} from './types';

export interface SubmittedSignature {
  signerPublicKey: string;
  signatureBase64: string;
}

/**
 * Cryptographically verifies submitted Ed25519 signatures against the transaction
 * hash for the specified network passphrase, and sums authorized signer weights.
 * Never requests or stores private signing keys.
 */
export function validateSubmittedSignatures(
  envelopeXdr: string,
  networkPassphrase: string,
  submittedSignatures: SubmittedSignature[],
  accountAuth: AccountAuthConfig,
  requiredWeight: number,
): SignatureValidationSummary {
  const tx = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
  const txHash = tx.hash();
  const envelopeFingerprint = computeEnvelopeFingerprint(tx.toXDR(), networkPassphrase);
  const signerWeights = new Map(accountAuth.signers.map((s) => [s.publicKey, s.weight]));

  const seenKeys = new Set<string>();
  const items: SignatureValidationItem[] = [];
  let validAuthorizedWeight = 0;

  for (const submitted of submittedSignatures) {
    const duplicate = seenKeys.has(submitted.signerPublicKey);
    seenKeys.add(submitted.signerPublicKey);

    if (!StrKey.isValidEd25519PublicKey(submitted.signerPublicKey)) {
      items.push({
        signerPublicKey: submitted.signerPublicKey,
        signatureBase64: submitted.signatureBase64,
        valid: false,
        authorized: false,
        weight: 0,
        duplicate,
        reason: 'Invalid Ed25519 public key format.',
      });
      continue;
    }

    let valid = false;
    try {
      const rawSig = Buffer.from(submitted.signatureBase64, 'base64');
      valid = Keypair.fromPublicKey(submitted.signerPublicKey).verify(txHash, rawSig);
    } catch {
      valid = false;
    }

    const weight = signerWeights.get(submitted.signerPublicKey) ?? 0;
    const authorized = weight > 0;

    if (valid && authorized && !duplicate) {
      validAuthorizedWeight += weight;
    }

    let reason = 'Signature verified for authorized signer.';
    if (duplicate) {
      reason = 'Duplicate signature from same signer ignored for weight calculation.';
    } else if (!valid) {
      reason = 'Cryptographic signature verification failed against transaction hash and network.';
    } else if (!authorized) {
      reason = 'Signature is valid but public key is not an authorized signer with positive weight.';
    }

    items.push({
      signerPublicKey: submitted.signerPublicKey,
      signatureBase64: submitted.signatureBase64,
      valid,
      authorized,
      weight: valid && authorized && !duplicate ? weight : 0,
      duplicate,
      reason,
    });
  }

  const validSigners = new Set(
    items.filter((i) => i.valid && i.authorized && !i.duplicate).map((i) => i.signerPublicKey),
  );
  const missingSigners = accountAuth.signers
    .filter((s) => s.weight > 0 && !validSigners.has(s.publicKey))
    .map((s) => s.publicKey);

  return {
    envelopeFingerprint,
    networkPassphrase,
    totalSubmitted: submittedSignatures.length,
    validAuthorizedWeight,
    requiredWeight,
    satisfied: validAuthorizedWeight >= requiredWeight,
    missingSigners,
    items,
  };
}
