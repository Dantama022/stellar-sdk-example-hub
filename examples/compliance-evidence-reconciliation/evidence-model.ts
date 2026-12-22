import {
  AdapterResult,
  EvidenceCategory,
  EvidenceRecord,
  EvidenceRecordId,
  ReconciliationStatus,
  SourceInventoryEntry,
} from './types';

export const RECONCILIATION_RULE_VERSION = '1.0.0';

export const APPLICATION_ONLY_DISCLAIMER =
  'Reconciliation findings are application-level assessments of collected evidence. ' +
  'They are not Stellar ledger protocol attestations and do not authenticate off-chain records.';

export const EVIDENCE_CATEGORIES: readonly EvidenceCategory[] = [
  'account_balance',
  'account_configuration',
  'transaction_record',
  'transaction_operation_result',
  'asset_metadata',
  'trustline_authorization',
  'soroban_contract_state',
  'contract_invocation_result',
  'compliance_evaluation_record',
];

export const RECONCILIATION_STATUSES: readonly ReconciliationStatus[] = [
  'consistent',
  'inconsistent',
  'incomplete',
  'stale',
  'ambiguous',
  'unverifiable',
];

export class EvidenceModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvidenceModelError';
  }
}

export function isEvidenceCategory(value: unknown): value is EvidenceCategory {
  return typeof value === 'string' && (EVIDENCE_CATEGORIES as readonly string[]).includes(value);
}

export function validateEvidenceRecord(record: EvidenceRecord): void {
  if (!record.evidenceId || typeof record.evidenceId !== 'string') {
    throw new EvidenceModelError('Evidence record requires a non-empty evidenceId');
  }
  if (!record.sourceSystem || typeof record.sourceSystem !== 'string') {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} requires a sourceSystem`);
  }
  if (!record.sourceRecordId || typeof record.sourceRecordId !== 'string') {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} requires a sourceRecordId`);
  }
  if (!isEvidenceCategory(record.category)) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} has an unknown evidence category`);
  }
  if (!record.network || typeof record.network !== 'string') {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} requires a normalized network`);
  }
  if (!Number.isFinite(Date.parse(record.observedAt))) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} has an invalid observedAt`);
  }
  if (!Number.isFinite(Date.parse(record.retrievedAt))) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} has an invalid retrievedAt`);
  }
  if (
    record.ledgerSequence !== undefined &&
    record.ledgerSequence !== null &&
    (!Number.isInteger(record.ledgerSequence) || record.ledgerSequence < 0)
  ) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} has an invalid ledgerSequence`);
  }
  if (!record.payload || typeof record.payload !== 'object' || Array.isArray(record.payload)) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} requires an object payload`);
  }
  if (
    !record.originalPayload ||
    typeof record.originalPayload !== 'object' ||
    Array.isArray(record.originalPayload)
  ) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} requires an originalPayload`);
  }
  if (!RECONCILIATION_STATUSES.includes(record.reconciliationStatus)) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} has an invalid reconciliationStatus`);
  }
  if (!Array.isArray(record.conflictRefs) || !Array.isArray(record.normalizationNotes)) {
    throw new EvidenceModelError(`Evidence ${record.evidenceId} requires array metadata fields`);
  }
}

export function indexEvidenceById(records: EvidenceRecord[]): Map<EvidenceRecordId, EvidenceRecord> {
  const index = new Map<EvidenceRecordId, EvidenceRecord>();
  for (const record of records) {
    if (index.has(record.evidenceId)) {
      throw new EvidenceModelError(`Duplicate evidenceId: ${record.evidenceId}`);
    }
    index.set(record.evidenceId, record);
  }
  return index;
}

export function buildSourceInventory(results: AdapterResult[]): SourceInventoryEntry[] {
  return results.map((result) => ({
    sourceId: result.sourceId,
    sourceKind: result.sourceKind,
    status: result.ok ? 'available' : 'unavailable',
    recordCount: result.records.length,
    retrievedAt: result.retrievedAt,
    error: result.error,
  }));
}

export function sourceValuesById(
  records: EvidenceRecord[],
): Map<EvidenceRecordId, { sourceSystem: string; value: unknown }> {
  const values = new Map<EvidenceRecordId, { sourceSystem: string; value: unknown }>();
  for (const record of records) {
    values.set(record.evidenceId, { sourceSystem: record.sourceSystem, value: record });
  }
  return values;
}
