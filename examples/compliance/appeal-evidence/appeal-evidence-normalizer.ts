import { StrKey } from '@stellar/stellar-sdk';
import {
  normalizeAccountRef,
  normalizeNetworkIdentifier,
  normalizeTimestamp,
  normalizeTransactionHash,
} from '../../compliance-evidence-reconciliation/normalizer';
import { AssessableEvidence, NormalizationIssue, NormalizedEvidence } from './types';

const HASH = /^[0-9a-f]{64}$/;
/** Timestamps without an offset would be read in the local zone, so they are rejected. */
const ZONED = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/;

export function evidenceKey(e: Pick<AssessableEvidence, 'evidenceId' | 'revisionId'>): string {
  return `${e.evidenceId}@${e.revisionId}`;
}

/** Normalises references only. Judging the evidence happens elsewhere. */
export function normalizeEvidence(
  record: AssessableEvidence,
  origin: 'original' | 'appeal',
): NormalizedEvidence {
  const submitted = structuredClone(record);
  const issues: NormalizationIssue[] = [];
  const issue = (field: string, code: string): void => {
    issues.push({ field, code });
  };
  if (!record.evidenceId?.trim()) issue('evidenceId', 'missing');
  if (!record.revisionId?.trim()) issue('revisionId', 'missing');

  let transactionHash: string | null = null;
  if (record.transactionHash !== undefined) {
    const value = normalizeTransactionHash(record.transactionHash).value;
    if (value && HASH.test(value)) transactionHash = value;
    else issue('transactionHash', 'malformed');
  }

  let accountId: string | null = null;
  if (record.accountId !== undefined) {
    const value = normalizeAccountRef(record.accountId).value;
    if (value && StrKey.isValidEd25519PublicKey(value)) accountId = value;
    else issue('accountId', 'malformed');
  }

  let network: string | null = null;
  if (record.network !== undefined) {
    network = normalizeNetworkIdentifier(record.network).value;
    if (!network || network.startsWith('custom:')) issue('network', 'unrecognized');
  }

  let collectedAt: string | null = null;
  if (record.collectedAt !== undefined) {
    if (ZONED.test(record.collectedAt)) {
      collectedAt = normalizeTimestamp(record.collectedAt).value;
    }
    if (!collectedAt) issue('collectedAt', 'malformed');
  }

  return { submitted, origin, transactionHash, accountId, network, collectedAt, issues };
}
