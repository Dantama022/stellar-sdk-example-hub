export type SourceAuthority = 'on_chain_authoritative' | 'application_record' | 'external_attested' | 'unverified';

export interface EvidenceSource {
  sourceId: string;
  name: string;
  authority: SourceAuthority;
}

export interface EvidenceRecord {
  evidenceId: string;
  sourceId: string;
  evidenceType: string;
  transactionHash?: string;
  accountId?: string;
  network?: string;
  timestamp?: string;
  fields: Record<string, unknown>;
}

export interface NormalizedEvidenceRecord extends EvidenceRecord {
  original: {
    transactionHash?: string;
    accountId?: string;
    network?: string;
    timestamp?: string;
    fields: Record<string, unknown>;
  };
  normalized: {
    transactionHash?: string;
    accountId?: string;
    network?: string;
    timestamp?: string;
  };
  validationErrors: string[];
}

const TX_HASH_RE = /^[a-f0-9]{64}$/i;
const STELLAR_ACCOUNT_RE = /^G[A-Z2-7]{55}$/;
const MUXED_ACCOUNT_RE = /^M[A-Z2-7]{68}$/;

export function normalizeTransactionHash(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const v = value.trim().toLowerCase();
  return v.length ? v : undefined;
}

export function normalizeAccountId(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const v = value.trim().toUpperCase();
  return v.length ? v : undefined;
}

export function normalizeNetwork(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const v = value.trim().toLowerCase();
  return v.length ? v : undefined;
}

export function normalizeTimestamp(value?: string): string | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  if (!v) return undefined;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return undefined;
  return new Date(t).toISOString();
}

export function normalizeEvidenceRecord(record: EvidenceRecord): NormalizedEvidenceRecord {
  const validationErrors: string[] = [];
  const normalizedTx = normalizeTransactionHash(record.transactionHash);
  const normalizedAccount = normalizeAccountId(record.accountId);
  const normalizedNet = normalizeNetwork(record.network);
  const normalizedTs = normalizeTimestamp(record.timestamp);

  if (record.transactionHash && !normalizedTx) validationErrors.push('transactionHash is empty after normalization.');
  if (normalizedTx && !TX_HASH_RE.test(normalizedTx)) validationErrors.push(`Malformed transaction hash: ${record.transactionHash}`);
  if (record.accountId && !normalizedAccount) validationErrors.push('accountId is empty after normalization.');
  if (normalizedAccount && !(STELLAR_ACCOUNT_RE.test(normalizedAccount) || MUXED_ACCOUNT_RE.test(normalizedAccount))) {
    validationErrors.push(`Malformed account identifier: ${record.accountId}`);
  }
  if (record.timestamp && !normalizedTs) validationErrors.push(`Malformed timestamp: ${record.timestamp}`);
  if (!record.evidenceId) validationErrors.push('Missing evidenceId.');
  if (!record.sourceId) validationErrors.push('Missing sourceId.');
  if (!record.evidenceType) validationErrors.push('Missing evidenceType.');

  return {
    ...record,
    original: {
      transactionHash: record.transactionHash,
      accountId: record.accountId,
      network: record.network,
      timestamp: record.timestamp,
      fields: { ...record.fields },
    },
    normalized: {
      transactionHash: normalizedTx,
      accountId: normalizedAccount,
      network: normalizedNet,
      timestamp: normalizedTs,
    },
    validationErrors,
  };
}

export function normalizeEvidenceRecords(records: EvidenceRecord[]): NormalizedEvidenceRecord[] {
  return records.map(normalizeEvidenceRecord);
}
