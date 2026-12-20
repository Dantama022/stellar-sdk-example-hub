import {
  PolicyEvaluationReport,
  PolicyOutcome,
  PolicyRule,
  RuleEvaluationResult,
  TransactionPolicy,
} from '../transaction-policy-engine/types';

export interface PolicyVersionRecord {
  versionId: string;
  policy: TransactionPolicy;
  contentHash: string;
  createdAt: string;
  description?: string;
}

export interface PolicyRuleChange {
  ruleId: string;
  changeType: 'added' | 'removed' | 'modified';
  summary: string;
  before?: PolicyRule;
  after?: PolicyRule;
}

export interface PolicyDiffResult {
  fromVersionId: string;
  toVersionId: string;
  changes: PolicyRuleChange[];
  metadataChanged: boolean;
  summary: string[];
}

export interface IntegrityCheckResult {
  versionId: string;
  expectedHash: string;
  actualHash: string;
  valid: boolean;
  note: string;
}

export interface EvaluationHistoryRecord {
  recordId: string;
  transactionHash: string | null;
  envelopeFingerprint: string | null;
  policyVersionId: string;
  policyContentHash: string;
  evaluatedAt: string;
  overallDecision: PolicyOutcome;
  ruleOutcomes: RuleEvaluationResult[];
  warnings: string[];
  errors: string[];
  /** Optional raw XDR kept strictly for deterministic reproduction (never secrets). */
  envelopeXdr?: string;
  networkPassphrase?: string;
}

export interface ReproductionResult {
  recordId: string;
  mode: 'exact_match' | 'difference_detected' | 'unavailable_evidence';
  policyIntegrityValid: boolean;
  recordedDecision: PolicyOutcome;
  reproducedDecision: PolicyOutcome | null;
  differences: string[];
  reproducedReport?: PolicyEvaluationReport;
}

export interface RollbackEvent {
  eventId: string;
  fromVersionId: string | null;
  toVersionId: string;
  rolledBackAt: string;
  reason?: string;
  confirmed: true;
}

export interface AuditStoreState {
  activeVersionId: string | null;
  versions: Record<string, PolicyVersionRecord>;
  evaluations: EvaluationHistoryRecord[];
  rollbacks: RollbackEvent[];
}

export interface AuditReport {
  generatedAt: string;
  activeVersionId: string | null;
  versionHistory: PolicyVersionRecord[];
  integrityChecks: IntegrityCheckResult[];
  changeSummaries: PolicyDiffResult[];
  evaluations: EvaluationHistoryRecord[];
  rollbacks: RollbackEvent[];
  reproductions: ReproductionResult[];
  inconsistencies: string[];
  disclaimer: string;
}
