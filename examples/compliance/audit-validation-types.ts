export type ValidationSeverity = 'error' | 'warning' | 'info';
export type ValidationMode = 'strict' | 'warning';

export interface AuditDecisionRecord {
  decisionId: string;
  outcome: string;
  state: string;
  timestamp: string;
  transactionRef?: AuditTransactionRef;
  accountRefs?: string[];
  assetRefs?: string[];
  evidenceRefs?: string[];
  policyRef?: { policyId: string; policyVersion: string };
  reviewerIds?: string[];
  approvalIds?: string[];
  appealIds?: string[];
  network?: string;
}
export interface AuditLifecycleEvent {
  eventId: string;
  decisionId: string;
  eventType: string;
  previousState?: string | null;
  resultingState: string;
  timestamp: string;
  actorId?: string;
}
export interface AuditTransactionRef {
  network: string;
  transactionHash: string;
  account?: string;
  asset?: { code: string; issuer?: string };
}
export interface EvidenceRecordRef { evidenceId: string; kind?: string; hash?: string; }
export interface PolicyVersionRef { policyId: string; policyVersion: string; description?: string; }
export interface ReviewerRecord { reviewerId: string; name?: string; }
export interface ApprovalRecordRef { approvalId: string; decisionId: string; reviewerId: string; decision: string; timestamp: string; }
export interface AppealRecordRef { appealId: string; decisionId: string; status: string; timestamp: string; }
export interface AuditDatasetInput {
  decisions: AuditDecisionRecord[];
  events: AuditLifecycleEvent[];
  evidence?: EvidenceRecordRef[];
  policies?: PolicyVersionRef[];
  reviewers?: ReviewerRecord[];
  approvals?: ApprovalRecordRef[];
  appeals?: AppealRecordRef[];
}
export interface ValidationFinding {
  id: string;
  recordId: string;
  ruleId: string;
  severity: ValidationSeverity;
  description: string;
  relatedRecordIds: string[];
  suggestedRemediation: string;
}
