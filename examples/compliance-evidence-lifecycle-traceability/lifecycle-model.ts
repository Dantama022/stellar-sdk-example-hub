import {
  EvidenceCategory,
  EvidenceLifecycleRecord,
  LifecycleStatus,
  SourceKind,
  VerificationStatus,
} from './types';

export const APPLICATION_ONLY_DISCLAIMER =
  'Application-generated lifecycle events, off-chain evidence, and audit timelines are not ' +
  'authenticated by the Stellar network. Only explicitly ledger-verified facts carry on-chain proof; ' +
  'all other entries are application or external-source records.';

export const LIFECYCLE_EVENT_TYPES: readonly LifecycleStatus[] = [
  'created',
  'collected',
  'validated',
  'reviewed',
  'updated',
  'exported',
  'archived',
  'rejected',
];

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

export const SOURCE_KINDS: readonly SourceKind[] = [
  'horizon',
  'soroban_rpc',
  'application_db',
  'monitoring_system',
  'external_service',
];

export class LifecycleModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LifecycleModelError';
  }
}

function validTimestamp(value: string): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validateEvidenceLifecycleRecord(record: EvidenceLifecycleRecord): void {
  if (!record.evidenceId || typeof record.evidenceId !== 'string') {
    throw new LifecycleModelError('Evidence record requires evidenceId');
  }
  if (!record.networkIdentifier || typeof record.networkIdentifier !== 'string') {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} requires networkIdentifier`);
  }
  if (!EVIDENCE_CATEGORIES.includes(record.evidenceCategory)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has an unknown category`);
  }
  if (!SOURCE_KINDS.includes(record.sourceData.sourceKind)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has an unknown sourceKind`);
  }
  if (!validTimestamp(record.sourceData.observedAt)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has invalid observedAt`);
  }
  if (!validTimestamp(record.applicationMetadata.createdAt)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has invalid createdAt`);
  }
  if (!validTimestamp(record.applicationMetadata.collectionTimestamp)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has invalid collectionTimestamp`);
  }
  if (!LIFECYCLE_EVENT_TYPES.includes(record.applicationMetadata.lifecycleStatus)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has invalid lifecycleStatus`);
  }
  const validVerification: VerificationStatus[] = [
    'unverified',
    'validated',
    'reviewed',
    'invalid',
    'archived',
  ];
  if (!validVerification.includes(record.applicationMetadata.verificationStatus)) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has invalid verificationStatus`);
  }
  if (
    record.relatedLedgerSequence !== undefined &&
    record.relatedLedgerSequence !== null &&
    (!Number.isInteger(record.relatedLedgerSequence) || record.relatedLedgerSequence < 0)
  ) {
    throw new LifecycleModelError(`Evidence ${record.evidenceId} has invalid relatedLedgerSequence`);
  }
}

export function createEvidenceLifecycleRecord(input: {
  evidenceId: string;
  networkIdentifier: string;
  relatedTransactionHash?: string;
  relatedLedgerSequence?: number;
  relatedAccountRefs?: string[];
  relatedAssetRefs?: string[];
  evidenceCategory: EvidenceCategory;
  sourceData: EvidenceLifecycleRecord['sourceData'];
  applicationMetadata: Partial<EvidenceLifecycleRecord['applicationMetadata']> &
    Pick<EvidenceLifecycleRecord['applicationMetadata'], 'createdAt' | 'collectionTimestamp'>;
}): EvidenceLifecycleRecord {
  const record: EvidenceLifecycleRecord = {
    evidenceId: input.evidenceId,
    networkIdentifier: input.networkIdentifier,
    relatedTransactionHash: input.relatedTransactionHash,
    relatedLedgerSequence: input.relatedLedgerSequence,
    relatedAccountRefs: [...(input.relatedAccountRefs ?? [])],
    relatedAssetRefs: [...(input.relatedAssetRefs ?? [])],
    evidenceCategory: input.evidenceCategory,
    sourceData: {
      ...input.sourceData,
      payload: JSON.parse(JSON.stringify(input.sourceData.payload)) as Record<string, unknown>,
    },
    applicationMetadata: {
      lifecycleStatus: 'created',
      verificationStatus: 'unverified',
      reviewNotes: [],
      tags: [],
      ...input.applicationMetadata,
    },
  };
  validateEvidenceLifecycleRecord(record);
  return record;
}
