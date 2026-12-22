export type EvidenceCategory =
  | 'account_balance'
  | 'account_configuration'
  | 'transaction_record'
  | 'transaction_operation_result'
  | 'asset_metadata'
  | 'trustline_authorization'
  | 'soroban_contract_state'
  | 'contract_invocation_result'
  | 'compliance_evaluation_record';

export type LifecycleStatus =
  | 'created'
  | 'collected'
  | 'validated'
  | 'reviewed'
  | 'updated'
  | 'exported'
  | 'archived'
  | 'rejected';

export type VerificationStatus = 'unverified' | 'validated' | 'reviewed' | 'invalid' | 'archived';
export type LifecycleEventType = LifecycleStatus;
export type FactOrigin = 'ledger_verified' | 'application_generated' | 'external_source';
export type SourceKind =
  | 'horizon'
  | 'soroban_rpc'
  | 'application_db'
  | 'monitoring_system'
  | 'external_service';

export interface SourceEvidenceData {
  sourceKind: SourceKind;
  sourceDescription: string;
  sourceRecordId: string;
  observedAt: string;
  ledgerSequence?: number;
  payload: Record<string, unknown>;
}

export interface ApplicationEvidenceMetadata {
  createdAt: string;
  collectionTimestamp: string;
  collectedBy?: string;
  verificationStatus: VerificationStatus;
  lifecycleStatus: LifecycleStatus;
  reviewNotes: string[];
  tags: string[];
}

export interface EvidenceLifecycleRecord {
  evidenceId: string;
  networkIdentifier: string;
  relatedTransactionHash?: string;
  relatedLedgerSequence?: number;
  relatedAccountRefs: string[];
  relatedAssetRefs: string[];
  evidenceCategory: EvidenceCategory;
  sourceData: SourceEvidenceData;
  applicationMetadata: ApplicationEvidenceMetadata;
}

export interface LifecycleEvent {
  eventId: string;
  evidenceId: string;
  eventType: LifecycleEventType;
  occurredAt: string;
  actorId: string;
  origin: 'application_generated';
  previousStatus?: LifecycleStatus;
  newStatus: LifecycleStatus;
  details: string;
  sourceReference?: string;
  metadata?: Record<string, unknown>;
}

export interface OnChainFact {
  factId: string;
  networkIdentifier: string;
  ledgerSequence: number;
  transactionHash?: string;
  accountRef?: string;
  description: string;
  occurredAt: string;
  origin: 'ledger_verified';
  proof: {
    ledgerHash?: string;
    verificationMethod: string;
  };
}

export interface OperationalEvent {
  eventId: string;
  occurredAt: string;
  origin: 'application_generated';
  description: string;
  networkIdentifier?: string;
  relatedTransactionHash?: string;
  relatedLedgerSequence?: number;
  relatedAccountRefs?: string[];
  actorId?: string;
}

export interface AuditTimelineEntry {
  sequence: number;
  occurredAt: string;
  origin: FactOrigin;
  entryId: string;
  kind: 'lifecycle_event' | 'on_chain_fact' | 'operational_event';
  evidenceId?: string;
  networkIdentifier: string;
  relatedTransactionHash?: string;
  relatedLedgerSequence?: number;
  relatedAccountRefs: string[];
  relatedAssetRefs: string[];
  summary: string;
  actorId?: string;
  lifecycleStatus?: LifecycleStatus;
  sourceReference?: string;
  authenticatedByStellarLedger: boolean;
  correlationBasis: string[];
}

export interface AuditTimeline {
  generatedAt: string;
  networkIdentifiers: string[];
  entries: AuditTimelineEntry[];
  evidenceIds: string[];
  duplicateEventIdsIgnored: string[];
  outOfOrderEvents: string[];
  warnings: string[];
  disclaimer: string;
}
