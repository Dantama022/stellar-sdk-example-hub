export type EvidenceRecordId = string;
export type SourceSystemId = string;
export type SourceRecordId = string;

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

export type ReconciliationStatus =
  | 'consistent'
  | 'inconsistent'
  | 'incomplete'
  | 'stale'
  | 'ambiguous'
  | 'unverifiable';

export type MatchConfidence = 'high' | 'medium' | 'low';
export type FieldPresence = 'present' | 'missing' | 'explicit_null';
export type SourceKind =
  | 'horizon'
  | 'soroban_rpc'
  | 'application_db'
  | 'external_verification'
  | 'mock';

export interface RawEvidenceRecord {
  sourceRecordId: SourceRecordId;
  category: EvidenceCategory;
  network?: string | null;
  accountRef?: string | null;
  contractRef?: string | null;
  transactionHash?: string | null;
  ledgerSequence?: number | string | null;
  observedAt?: string | Date | null;
  retrievedAt?: string | Date | null;
  payload: Record<string, unknown>;
  sourceMetadata?: Record<string, unknown>;
}

export interface EvidenceRecord {
  evidenceId: EvidenceRecordId;
  sourceSystem: SourceSystemId;
  sourceKind: SourceKind;
  sourceRecordId: SourceRecordId;
  category: EvidenceCategory;
  network: string;
  accountRef?: string | null;
  contractRef?: string | null;
  transactionHash?: string | null;
  ledgerSequence?: number | null;
  observedAt: string;
  retrievedAt: string;
  payload: Record<string, unknown>;
  originalPayload: Record<string, unknown>;
  sourceMetadata: Record<string, unknown>;
  normalizationNotes: string[];
  reconciliationStatus: ReconciliationStatus;
  conflictRefs: string[];
}

export interface NormalizationConfig {
  defaultRetrievedAt: string;
  networkAliases?: Record<string, string>;
  sourceIdPrefix?: string;
}

export interface AdapterContext {
  asOf: string;
  network?: string;
  accountRefs?: string[];
  transactionHashes?: string[];
}

export interface EvidenceSourceAdapter {
  readonly sourceId: SourceSystemId;
  readonly sourceKind: SourceKind;
  fetchEvidence(context: AdapterContext): Promise<RawEvidenceRecord[]>;
}

export interface AdapterResult {
  sourceId: SourceSystemId;
  sourceKind: SourceKind;
  ok: boolean;
  records: RawEvidenceRecord[];
  retrievedAt: string;
  error?: string;
}

export interface SourceInventoryEntry {
  sourceId: SourceSystemId;
  sourceKind: SourceKind;
  status: 'available' | 'unavailable';
  recordCount: number;
  retrievedAt: string;
  error?: string;
}

export type MatchingStrategyId =
  | 'transaction_hash'
  | 'account_snapshot'
  | 'ledger_sequence'
  | 'contract_state';

export interface MatchingStrategyConfig {
  strategyId: MatchingStrategyId;
  enabled: boolean;
  requireNetworkMatch: boolean;
  categories: EvidenceCategory[];
}

export interface MatchingConfig {
  strategies: MatchingStrategyConfig[];
  timestampToleranceMs: number;
}

export interface MatchExplanation {
  strategyId: MatchingStrategyId;
  matchKey: string;
  reason: string;
}

export interface DuplicateReference {
  duplicateEvidenceId: EvidenceRecordId;
  originalEvidenceId: EvidenceRecordId;
  scope: 'within_source' | 'across_sources';
  reason: string;
}

export interface MatchGroup {
  matchId: string;
  strategyId: MatchingStrategyId;
  matchKey: string;
  evidenceIds: EvidenceRecordId[];
  sources: SourceSystemId[];
  confidence: MatchConfidence;
  ambiguous: boolean;
  ambiguityReasons: string[];
  explanations: MatchExplanation[];
  duplicates: DuplicateReference[];
}

export interface MatchResult {
  groups: MatchGroup[];
  duplicates: DuplicateReference[];
  ambiguousMatchIds: string[];
}

export interface FreshnessThresholds {
  maxObservationAgeMs: number;
  maxRetrievalAgeMs: number;
  unresponsiveSourceAfterMs: number;
  categoryOverrides?: Partial<Record<EvidenceCategory, { maxObservationAgeMs: number }>>;
}

export interface FreshnessAssessment {
  evidenceId: EvidenceRecordId;
  sourceSystem: SourceSystemId;
  status: 'fresh' | 'stale' | 'unverifiable';
  observationAgeMs?: number;
  retrievalAgeMs?: number;
  reasons: string[];
}

export interface UnresponsiveSource {
  sourceId: SourceSystemId;
  lastSuccessfulRetrievalAt?: string;
  reason: string;
}

export interface FreshnessResult {
  assessments: FreshnessAssessment[];
  staleEvidenceIds: EvidenceRecordId[];
  unresponsiveSources: UnresponsiveSource[];
}

export type ConsistencyRuleId =
  | 'transaction_hash_agreement'
  | 'network_identity_agreement'
  | 'ledger_sequence_agreement'
  | 'account_identifier_agreement'
  | 'balance_snapshot_consistency'
  | 'asset_identifier_consistency'
  | 'transaction_outcome_consistency'
  | 'contract_state_observation_consistency'
  | 'evidence_timestamp_compatibility';

export interface ConsistencyRule {
  ruleId: ConsistencyRuleId;
  description: string;
  field: string;
  categories?: EvidenceCategory[];
  strategies?: MatchingStrategyId[];
  minFreshnessMs?: number;
  maxObservationDeltaMs?: number;
  enabled: boolean;
}

export interface FieldValueObservation {
  sourceSystem: SourceSystemId;
  evidenceId: EvidenceRecordId;
  value: unknown;
  presence: FieldPresence;
  observedAt: string;
}

export interface ConsistencyFinding {
  findingId: string;
  ruleId: ConsistencyRuleId;
  ruleVersion: string;
  matchId: string;
  classification: ReconciliationStatus;
  field: string;
  affectedEvidenceIds: EvidenceRecordId[];
  observedValues: FieldValueObservation[];
  explanation: string;
  recommendedActions: string[];
}

export interface ConflictRecord {
  conflictId: string;
  findingIds: string[];
  matchId: string;
  ruleId: ConsistencyRuleId;
  field: string;
  affectedEvidenceIds: EvidenceRecordId[];
  sourceValues: FieldValueObservation[];
  explanation: string;
  status: 'open' | 'resolved';
  resolutionHistory: ManualResolutionDecision[];
  recommendedActions: string[];
}

export type ManualResolutionChoice =
  | 'accept_source'
  | 'accept_value'
  | 'request_additional_retrieval'
  | 'mark_unverifiable';

export interface ManualResolutionDecision {
  decisionId: string;
  choice: ManualResolutionChoice;
  decidedBy: string;
  reason: string;
  decidedAt: string;
  authoritativeSourceId?: SourceSystemId;
  resolvedValue?: unknown;
  justificationReference?: string;
}

export interface SourcePrecedencePolicy {
  sourceOrder: SourceSystemId[];
  justification: string;
  approvedBy: string;
  approvedAt: string;
}

export interface ReconciliationExecution {
  executionId: string;
  previousExecutionId?: string;
  executedAt: string;
  asOf: string;
  ruleVersion: string;
  sourceInventory: SourceInventoryEntry[];
  evidenceRecords: EvidenceRecord[];
  matches: MatchResult;
  freshness: FreshnessResult;
  findings: ConsistencyFinding[];
  conflicts: ConflictRecord[];
  resolvedConflictIds: string[];
  unresolvedConflictIds: string[];
  recommendedActions: string[];
  applicationOnlyDisclaimer: string;
}

export interface ReconciliationReport {
  executionId: string;
  previousExecutionId?: string;
  executedAt: string;
  asOf: string;
  ruleVersion: string;
  sourcesEvaluated: SourceInventoryEntry[];
  sourcesUnavailable: SourceInventoryEntry[];
  evidenceRecordsProcessed: number;
  successfulMatches: number;
  duplicateRecords: DuplicateReference[];
  findings: ConsistencyFinding[];
  inconsistentRecords: EvidenceRecordId[];
  staleRecords: EvidenceRecordId[];
  ambiguousMatches: string[];
  unresolvedConflicts: ConflictRecord[];
  resolvedConflicts: ConflictRecord[];
  recommendedActions: string[];
  applicationOnlyDisclaimer: string;
}
