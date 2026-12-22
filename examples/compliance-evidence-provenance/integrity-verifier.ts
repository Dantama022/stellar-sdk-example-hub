import { computeEvidenceDigest } from './evidence-fingerprint';
import { EvidenceStore } from './evidence-store';
import { VerificationResult } from './types';

export function verifyEvidenceIntegrity(
  evidenceId: string,
  store: EvidenceStore,
  verifiedAt: string
): VerificationResult {
  const record = store.get(evidenceId);
  if (!record) {
    return {
      evidenceId,
      version: 0,
      status: 'MISSING_EVIDENCE',
      expectedDigest: '',
      actualDigest: null,
      message: `Evidence ${evidenceId} not found in store.`,
      verifiedAt,
    };
  }

  if (record.digestAlgorithm !== 'SHA-256') {
    return {
      evidenceId,
      version: record.version,
      status: 'UNSUPPORTED_ALGORITHM',
      expectedDigest: record.contentDigest,
      actualDigest: null,
      message: `Unsupported digest algorithm: ${record.digestAlgorithm}`,
      verifiedAt,
    };
  }

  const actualDigest = computeEvidenceDigest(record.payload, record.digestAlgorithm);
  if (actualDigest !== record.contentDigest) {
    return {
      evidenceId,
      version: record.version,
      status: 'TAMPERED_DIGEST_MISMATCH',
      expectedDigest: record.contentDigest,
      actualDigest,
      message: `Digest mismatch for ${evidenceId}: expected ${record.contentDigest}, got ${actualDigest}.`,
      verifiedAt,
    };
  }

  return {
    evidenceId,
    version: record.version,
    status: 'VERIFIED',
    expectedDigest: record.contentDigest,
    actualDigest,
    message: 'Evidence integrity verified against recorded SHA-256 digest.',
    verifiedAt,
  };
}
