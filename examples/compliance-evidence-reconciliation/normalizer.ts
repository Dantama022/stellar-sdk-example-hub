import {
  EvidenceRecord,
  FieldPresence,
  NormalizationConfig,
  RawEvidenceRecord,
  SourceKind,
} from './types';

const DEFAULT_NETWORK_ALIASES: Record<string, string> = {
  public: 'public',
  mainnet: 'public',
  'stellar:mainnet': 'public',
  'https://horizon.stellar.org': 'public',
  'https://horizon.stellar.org/': 'public',
  testnet: 'testnet',
  'stellar:testnet': 'testnet',
  'https://horizon-testnet.stellar.org': 'testnet',
  'https://horizon-testnet.stellar.org/': 'testnet',
  futurenet: 'futurenet',
  'stellar:futurenet': 'futurenet',
  'https://horizon-futurenet.stellar.org': 'futurenet',
  'https://horizon-futurenet.stellar.org/': 'futurenet',
  'soroban-testnet': 'testnet',
  'soroban-mainnet': 'public',
};

const HEX_64 = /^[0-9a-f]{64}$/;
const STRKEY_G = /^G[A-Z2-7]{55}$/;
const STRKEY_C = /^C[A-Z2-7]{55}$/;

export interface NormalizedField<T> {
  value: T | null;
  presence: FieldPresence;
  original: unknown;
  note?: string;
}

export function fieldPresence(container: Record<string, unknown>, key: string): FieldPresence {
  if (!Object.prototype.hasOwnProperty.call(container, key) || container[key] === undefined) {
    return 'missing';
  }
  return container[key] === null ? 'explicit_null' : 'present';
}

export function normalizeTimestamp(
  value: string | Date | number | null | undefined,
): NormalizedField<string> {
  if (value === undefined) {
    return { value: null, presence: 'missing', original: value };
  }
  if (value === null) {
    return { value: null, presence: 'explicit_null', original: value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return {
        value: null,
        presence: 'present',
        original: value,
        note: 'invalid_timestamp_number',
      };
    }
    return {
      value: new Date(value).toISOString(),
      presence: 'present',
      original: value,
      note: 'epoch_milliseconds_converted_to_utc',
    };
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return { value: null, presence: 'present', original: value, note: 'invalid_timestamp_string' };
  }
  return {
    value: date.toISOString(),
    presence: 'present',
    original: value,
    note: date.toISOString() !== String(value) ? 'timestamp_normalized_to_utc' : undefined,
  };
}

export function normalizeNetworkIdentifier(
  value: string | null | undefined,
  aliases: Record<string, string> = DEFAULT_NETWORK_ALIASES,
): NormalizedField<string> {
  if (value === undefined) {
    return { value: null, presence: 'missing', original: value };
  }
  if (value === null) {
    return { value: null, presence: 'explicit_null', original: value };
  }
  const trimmed = value.trim();
  const lookup = trimmed.toLowerCase();
  const mapped = aliases[lookup] ?? aliases[trimmed];
  if (mapped) {
    return {
      value: mapped,
      presence: 'present',
      original: value,
      note: mapped !== value ? 'network_alias_mapped' : undefined,
    };
  }
  if (trimmed.length === 0) {
    return { value: null, presence: 'present', original: value, note: 'empty_network' };
  }
  return {
    value: `custom:${lookup}`,
    presence: 'present',
    original: value,
    note: 'unrecognized_network_preserved_without_equating',
  };
}

export function normalizeTransactionHash(
  value: string | null | undefined,
): NormalizedField<string> {
  if (value === undefined) {
    return { value: null, presence: 'missing', original: value };
  }
  if (value === null) {
    return { value: null, presence: 'explicit_null', original: value };
  }
  let cleaned = value.trim().toLowerCase();
  if (cleaned.startsWith('0x')) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.startsWith('hash:')) {
    cleaned = cleaned.slice(5);
  }
  if (!HEX_64.test(cleaned)) {
    return {
      value: cleaned.length > 0 ? cleaned : null,
      presence: 'present',
      original: value,
      note: 'transaction_hash_not_64_hex_chars',
    };
  }
  return {
    value: cleaned,
    presence: 'present',
    original: value,
    note: String(value) !== cleaned ? 'transaction_hash_case_normalized' : undefined,
  };
}

export function normalizeAccountRef(value: string | null | undefined): NormalizedField<string> {
  return normalizeStrKey(value, STRKEY_G, 'account');
}

export function normalizeContractRef(value: string | null | undefined): NormalizedField<string> {
  return normalizeStrKey(value, STRKEY_C, 'contract');
}

function normalizeStrKey(
  value: string | null | undefined,
  pattern: RegExp,
  kind: 'account' | 'contract',
): NormalizedField<string> {
  if (value === undefined) {
    return { value: null, presence: 'missing', original: value };
  }
  if (value === null) {
    return { value: null, presence: 'explicit_null', original: value };
  }
  const trimmed = String(value).trim();
  const normalized = trimmed.toUpperCase();
  if (!pattern.test(normalized)) {
    return {
      value: normalized.length > 0 ? normalized : null,
      presence: 'present',
      original: value,
      note: `${kind}_reference_not_valid_strkey`,
    };
  }
  return {
    value: normalized,
    presence: 'present',
    original: value,
    note: trimmed !== normalized ? `${kind}_reference_case_normalized` : undefined,
  };
}

export function normalizeLedgerSequence(
  value: number | string | null | undefined,
): NormalizedField<number> {
  if (value === undefined) {
    return { value: null, presence: 'missing', original: value };
  }
  if (value === null) {
    return { value: null, presence: 'explicit_null', original: value };
  }
  if (typeof value === 'string' && value.trim() === '') {
    return { value: null, presence: 'present', original: value, note: 'empty_ledger_sequence' };
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return { value: null, presence: 'present', original: value, note: 'invalid_ledger_sequence' };
  }
  return {
    value: parsed,
    presence: 'present',
    original: value,
    note: String(value) !== String(parsed) ? 'ledger_sequence_normalized' : undefined,
  };
}

export function normalizeAssetIdentifier(value: unknown): unknown {
  if (value === undefined || value === null) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.toUpperCase() === 'XLM' || trimmed.toUpperCase() === 'NATIVE') {
      return 'XLM';
    }
    const [code, issuer] = trimmed.split(':');
    if (issuer !== undefined) {
      return `${code.trim().toUpperCase()}:${issuer.trim().toUpperCase()}`;
    }
    return trimmed;
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const asset = value as Record<string, unknown>;
    const code = typeof asset.code === 'string' ? asset.code.trim().toUpperCase() : undefined;
    if (code === 'XLM' || asset.type === 'native') {
      return 'XLM';
    }
    const issuer =
      typeof asset.issuer === 'string' ? normalizeAccountRef(asset.issuer).value : undefined;
    if (code && issuer) {
      return `${code}:${issuer}`;
    }
    return { ...asset, ...(code ? { code } : {}), ...(issuer ? { issuer } : {}) };
  }
  return value;
}

function normalizePayloadValue(key: string, value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (key === 'asset' || key === 'asset_id' || key === 'assetId') {
    return normalizeAssetIdentifier(value);
  }
  if (key === 'transaction_hash' || key === 'transactionHash' || key === 'hash') {
    return normalizeTransactionHash(String(value)).value;
  }
  if (key === 'account' || key === 'account_id' || key === 'accountId' || key === 'source_account') {
    return normalizeAccountRef(String(value)).value;
  }
  if (key === 'contract' || key === 'contract_id' || key === 'contractId') {
    return normalizeContractRef(String(value)).value;
  }
  if (key === 'ledger' || key === 'ledger_sequence' || key === 'ledgerSequence') {
    return normalizeLedgerSequence(value as string | number).value;
  }
  if (
    key === 'observed_at' ||
    key === 'observedAt' ||
    key === 'timestamp' ||
    key === 'created_at' ||
    key === 'retrieved_at'
  ) {
    return normalizeTimestamp(value as string | Date | number).value;
  }
  if (key === 'network' || key === 'network_id' || key === 'networkId') {
    return normalizeNetworkIdentifier(String(value)).value;
  }
  if (key === 'balance' || key === 'amount' || key === 'fee' || key === 'available_balance') {
    return typeof value === 'number' ? String(value) : String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      item !== null && typeof item === 'object'
        ? normalizePayloadObject(item as Record<string, unknown>)
        : item,
    );
  }
  if (typeof value === 'object') {
    return normalizePayloadObject(value as Record<string, unknown>);
  }
  return value;
}

function normalizePayloadObject(payload: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    result[key] = normalizePayloadValue(key, value);
  }
  return result;
}

export function normalizeEvidenceRecord(
  raw: RawEvidenceRecord,
  sourceSystem: string,
  sourceKind: SourceKind,
  config: NormalizationConfig,
): EvidenceRecord {
  const notes: string[] = [];
  const track = <T>(label: string, field: NormalizedField<T>): T | null => {
    if (field.note) {
      notes.push(`${label}: ${field.note}`);
    }
    return field.value;
  };

  const network = track('network', normalizeNetworkIdentifier(raw.network, config.networkAliases));
  const transactionHash = track('transactionHash', normalizeTransactionHash(raw.transactionHash));
  const accountRef = track('accountRef', normalizeAccountRef(raw.accountRef));
  const contractRef = track('contractRef', normalizeContractRef(raw.contractRef));
  const ledgerSequence = track('ledgerSequence', normalizeLedgerSequence(raw.ledgerSequence));
  const observed = track('observedAt', normalizeTimestamp(raw.observedAt));
  const retrieved = track('retrievedAt', normalizeTimestamp(raw.retrievedAt));

  if (!network) {
    notes.push('network: missing (cannot establish network identity)');
  }
  if (!observed) {
    notes.push('observedAt: missing (treated as unverifiable freshness)');
  }

  const originalPayload = JSON.parse(JSON.stringify(raw.payload)) as Record<string, unknown>;
  const payload = normalizePayloadObject(originalPayload);

  const prefix = config.sourceIdPrefix ?? 'ev';
  const evidenceId = `${prefix}:${sourceSystem}:${raw.sourceRecordId}`;

  return {
    evidenceId,
    sourceSystem,
    sourceKind,
    sourceRecordId: raw.sourceRecordId,
    category: raw.category,
    network: network ?? 'unspecified',
    accountRef: accountRef ?? (fieldPresence(raw as unknown as Record<string, unknown>, 'accountRef') === 'explicit_null' ? null : undefined),
    contractRef:
      contractRef ??
      (fieldPresence(raw as unknown as Record<string, unknown>, 'contractRef') === 'explicit_null'
        ? null
        : undefined),
    transactionHash:
      transactionHash ??
      (fieldPresence(raw as unknown as Record<string, unknown>, 'transactionHash') === 'explicit_null'
        ? null
        : undefined),
    ledgerSequence:
      ledgerSequence ??
      (fieldPresence(raw as unknown as Record<string, unknown>, 'ledgerSequence') === 'explicit_null'
        ? null
        : undefined),
    observedAt: observed ?? config.defaultRetrievedAt,
    retrievedAt: retrieved ?? config.defaultRetrievedAt,
    payload,
    originalPayload,
    sourceMetadata: JSON.parse(JSON.stringify(raw.sourceMetadata ?? {})) as Record<string, unknown>,
    normalizationNotes: notes,
    reconciliationStatus: 'unverifiable',
    conflictRefs: [],
  };
}

export function normalizeEvidenceRecords(
  rawRecords: Array<{ sourceSystem: string; sourceKind: SourceKind; record: RawEvidenceRecord }>,
  config: NormalizationConfig,
): EvidenceRecord[] {
  return rawRecords.map(({ sourceSystem, sourceKind, record }) =>
    normalizeEvidenceRecord(record, sourceSystem, sourceKind, config),
  );
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(',')}}`;
}

export function payloadFingerprint(record: EvidenceRecord): string {
  return stableStringify({
    category: record.category,
    network: record.network,
    accountRef: record.accountRef,
    contractRef: record.contractRef,
    transactionHash: record.transactionHash,
    ledgerSequence: record.ledgerSequence,
    observedAt: record.observedAt,
    payload: record.payload,
  });
}
