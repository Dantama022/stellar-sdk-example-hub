export const APPLICATION_RETENTION_DISCLAIMER =
  'Application-level compliance workflow. Retention decisions do not reflect Stellar ledger state and depend on applicable legal and contractual obligations.';

export type PolicyStatus = 'draft' | 'active' | 'retired';

export type DeletionEligibility =
  | 'deletion_allowed'
  | 'deletion_requires_review'
  | 'deletion_prohibited';

export type LegalHoldInteraction =
  | 'overridden_by_legal_hold'
  | 'independent_of_legal_hold';

/** Reference to a Stellar transaction hash, account, or network the evidence relates to. */
export interface EvidenceReference {
  network: string;
  transactionHash?: string;
  accountRef?: string;
}

export interface PolicyScope {
  evidenceCategories: string[];
  networks?: string[];
  transactionRefs?: string[];
  accountRefs?: string[];
}

export interface RetentionPolicy {
  policyId: string;
  policyVersion: string;
  status: PolicyStatus;
  priority: number;
  scope: PolicyScope;
  /** Retention duration in days from the evidence collection timestamp. */
  retentionDurationDays: number;
  minRetentionDays?: number;
  maxRetentionDays?: number;
  deletionEligibility: DeletionEligibility;
  legalHoldInteraction: LegalHoldInteraction;
  effectiveFrom: string;
  effectiveTo?: string;
}

export interface LegalHold {
  holdId: string;
  active: boolean;
  description: string;
}

export interface EvidenceRecord {
  evidenceId: string;
  category: string;
  reference: EvidenceReference;
  collectedAt: string;
  assignedPolicyId?: string;
  assignedPolicyVersion?: string;
  expirationTimestamp?: string;
  legalHolds: LegalHold[];
  /** Immutable application-level history of policy assignments. */
  policyHistory?: PolicyAssignmentEvent[];
}

export interface PolicyAssignmentEvent {
  policyId: string;
  policyVersion: string;
  assignedAt: string;
  reason: string;
}

export type RootCauseAnalysisId = string;
export type FindingId = string;
export type SamplingRunRef = string;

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

export type RootCauseCategory =
  | 'policy_ambiguity'
  | 'incorrect_implementation'
  | 'incomplete_evidence_collection'
  | 'data_quality_failure'
  | 'reviewer_training_gap'
  | 'access_control_weakness'
  | 'workflow_configuration_error'
  | 'external_dependency_failure';

export type InvestigationStatus =
  | 'initiated'
  | 'findings_collected'
  | 'factors_identified'
  | 'root_cause_proposed'
  | 'evidence_attached'
  | 'reviewed'
  | 'confirmed'
  | 'rejected'
  | 'closed'
  | 'reopened';

export type VerificationStatus =
  | 'unverified'
  | 'pending_verification'
  | 'verified'
  | 'failed_verification';

export interface ContributingFactorItem {
  factorId: string;
  description: string;
  observedSymptomRef?: string;
}

export interface InvestigationRecord {
  investigationId: RootCauseAnalysisId;
  relatedFindingIds: FindingId[];
  samplingRunRefs: SamplingRunRef[];
  evidenceCategory: EvidenceCategory;
  rootCauseCategory: RootCauseCategory;
  status: InvestigationStatus;
  contributingFactors: ContributingFactorItem[];
  supportingEvidenceRefs: string[];
  investigationOwner: string;
  analysisTimestamp: string;
  verificationStatus: VerificationStatus;
  proposedRootCause?: string;
  reviewerId?: string;
  reviewComment?: string;
  reopenHistory?: Array<{ reopenedAt: string; reopenedBy: string; reason: string }>;
}

export interface QAFindingRecord {
  findingId: FindingId;
  samplingRunRef: SamplingRunRef;
  evidenceCategory: EvidenceCategory;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  workflowStage?: string;
  policyVersion?: string;
  observedAt: string;
  description: string;
  stellarTransactionHash?: string;
}

export interface CorrectiveActionRecord {
  actionId: string;
  linkedInvestigationId: RootCauseAnalysisId;
  description: string;
  owner: string;
  expectedOutcome: string;
  targetCompletionDate: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  implementationStatus: 'not_started' | 'in_progress' | 'completed';
  verificationCriteria: string;
}

export interface EffectivenessEvaluationInput {
  actionId: string;
  preRemediationFindings: QAFindingRecord[];
  postRemediationFindings: QAFindingRecord[];
  observationWindowDays: number;
  minObservationsRequired: number;
  successCriteria: {
    maxAllowableRecurrenceRate: number;
    zeroCriticalFindings: boolean;
  };
}

export interface EffectivenessResult {
  actionId: string;
  isEffective: boolean;
  recurrenceRate: number;
  preRemediationCount: number;
  postRemediationCount: number;
  observationCount: number;
  insufficientObservations: boolean;
  reasons: string[];
}

export interface RegressionAlert {
  alertId: string;
  findingId: FindingId;
  historicalInvestigationId: RootCauseAnalysisId;
  severity: string;
  message: string;
  detectedAt: string;
}

export interface ComplianceReportPayload {
  reportId: string;
  generatedAt: string;
  investigations: InvestigationRecord[];
  correctiveActions: CorrectiveActionRecord[];
  effectivenessEvaluations: EffectivenessResult[];
  regressionAlerts: RegressionAlert[];
}
