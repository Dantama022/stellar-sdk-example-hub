/**
 * Core types for the Compliance Policy Decision Replay & Historical Consistency Auditor (ISSUE-509).
 */

export type ReplayDecisionOutcome =
  | 'ALLOWED'
  | 'DENIED'
  | 'REQUIRES_ADDITIONAL_APPROVAL'
  | 'REQUIRES_MANUAL_REVIEW'
  | 'INSUFFICIENT_INFORMATION';

export type ReplayStatus =
  | 'EXACT_MATCH'
  | 'OUTCOME_MATCH_EXPLANATION_DIFF'
  | 'OUTCOME_MISMATCH'
  | 'INCOMPLETE_REPLAY'
  | 'UNVERIFIABLE_HISTORICAL_DECISION';

export interface EvaluationInputSnapshot {
  readonly workflowId: string;
  readonly transactionReference: string;
  readonly operationCategory: string;
  readonly network: 'TESTNET' | 'PUBLIC' | 'FUTURENET';
  readonly amountXlm: number;
  readonly signerCount: number;
  readonly evidenceReferences: readonly string[];
  readonly complete: boolean;
}

export interface HistoricalDecisionRecord {
  readonly decisionId: string;
  readonly workflowId: string;
  readonly transactionReference: string;
  readonly originalPolicyId: string;
  readonly originalPolicyVersion: string;
  readonly evaluatorVersion: string;
  readonly inputSnapshot: EvaluationInputSnapshot;
  readonly originalOutcome: ReplayDecisionOutcome;
  readonly triggeredRuleIds: readonly string[];
  readonly originalExplanation: string;
  readonly originalTimestamp: string;
}

export interface PolicySnapshot {
  readonly policyId: string;
  readonly version: string;
  readonly evaluatorVersion: string;
  readonly deprecated: boolean;
  readonly checksum: string;
  readonly maxAmountWithoutApproval: number;
  readonly minSignersRequired: number;
  readonly requiredEvidenceTypes: readonly string[];
}

export interface ReplayExecutionResult {
  readonly replayExecutionId: string;
  readonly decisionId: string;
  readonly status: ReplayStatus;
  readonly originalOutcome: ReplayDecisionOutcome;
  readonly replayedOutcome: ReplayDecisionOutcome | null;
  readonly originalExplanation: string;
  readonly replayedExplanation: string | null;
  readonly missingDependencies: readonly string[];
  readonly reason: string;
  readonly verificationTimestamp: string;
}

export interface ReplayAuditEntry {
  readonly auditId: string;
  readonly replayExecutionId: string;
  readonly decisionId: string;
  readonly initiatedBy: string;
  readonly authorized: boolean;
  readonly status: ReplayStatus;
  readonly timestamp: string;
}

export interface ConsistencyMetrics {
  readonly totalReplayed: number;
  readonly exactMatches: number;
  readonly explanationDifferences: number;
  readonly outcomeMismatches: number;
  readonly incompleteReplays: number;
  readonly unverifiableDecisions: number;
  readonly reproducibilityRate: number;
}

export interface HistoricalConsistencyReport {
  readonly reportId: string;
  readonly generatedAt: string;
  readonly metrics: ConsistencyMetrics;
  readonly results: readonly ReplayExecutionResult[];
  readonly auditTrail: readonly ReplayAuditEntry[];
}
