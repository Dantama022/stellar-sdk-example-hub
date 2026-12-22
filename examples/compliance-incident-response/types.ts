/**
 * Types for the Stellar Transaction Workflow Compliance Incident Response and
 * Remediation Coordinator (ISSUE-502).
 *
 * All coordination and remediation actions are application-level governance
 * operations unless explicitly authorized. Private signing keys are never
 * stored in incident records or execution logs.
 */

export type IncidentId = string;
export type TaskId = string;
export type RemediationActionId = string;
export type Clock = () => string;

export type IncidentCategory =
  | 'unauthorized_transaction_attempt'
  | 'suspicious_account_activity'
  | 'policy_violation'
  | 'evidence_integrity_failure'
  | 'transaction_execution_discrepancy'
  | 'access_control_violation'
  | 'repeated_transaction_workflow_failure';

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type IncidentPriority = 'P1' | 'P2' | 'P3' | 'P4';

export type IncidentStatus =
  | 'open'
  | 'investigating'
  | 'remediation_planned'
  | 'remediating'
  | 'verifying'
  | 'closed_resolved'
  | 'closed_accepted_risk'
  | 'reopened';

export interface SourceAlertSummary {
  alertId: string;
  fingerprint: string;
  category: string;
  severity: IncidentSeverity;
  workflowId: string;
  policyId: string;
  environment: string;
  evidenceRefs: string[];
  createdAt: string;
  summary: string;
  txHash?: string;
  accountId?: string;
}

export type InvestigationTaskStatus =
  | 'pending'
  | 'in_progress'
  | 'blocked'
  | 'completed'
  | 'cancelled';

export interface InvestigationTask {
  taskId: TaskId;
  incidentId: IncidentId;
  title: string;
  description: string;
  assignedTo: string;
  status: InvestigationTaskStatus;
  notes: Array<{ authorId: string; timestamp: string; note: string }>;
  unresolvedQuestions: string[];
  findingEvidenceRefs: string[];
  createdAt: string;
  updatedAt: string;
}

export type EvidenceProvenance = 'original_alert_evidence' | 'investigator_finding';

export type EvidenceIntegrityState =
  | 'valid'
  | 'invalid'
  | 'missing'
  | 'inaccessible'
  | 'unverified';

export interface StoredEvidenceRecord {
  evidenceId: string;
  workflowId: string;
  policyId: string;
  txHash?: string;
  accountId?: string;
  integrityStatus: 'valid' | 'invalid' | 'unverified';
  restrictedToRoles?: string[];
  payloadHash: string;
}

export interface CorrelatedEvidenceItem {
  evidenceId: string;
  provenance: EvidenceProvenance;
  accessible: boolean;
  integrityState: EvidenceIntegrityState;
  workflowId?: string;
  policyId?: string;
  txHash?: string;
  accountId?: string;
  immutableSnapshotHash?: string;
  note?: string;
}

export interface EvidenceCorrelationResult {
  incidentId: IncidentId;
  correlatedAt: string;
  correlatedByWorkflow: Record<string, string[]>;
  correlatedByPolicy: Record<string, string[]>;
  correlatedByTransaction: Record<string, string[]>;
  correlatedByAccount: Record<string, string[]>;
  items: CorrelatedEvidenceItem[];
  missingOrInaccessibleIds: string[];
}

export type RemediationActionType =
  | 'suspend_workflow'
  | 'disable_credential'
  | 'restrict_approval_path'
  | 'require_additional_authorization'
  | 'rotate_credential'
  | 'rerun_evidence_verification'
  | 'correct_configuration'
  | 'escalate_to_security';

export type ApproverRole =
  | 'compliance_lead'
  | 'security_officer'
  | 'treasury_admin'
  | 'platform_owner';

export interface ApprovalPolicy {
  requiredCount: number;
  allowedRoles: ApproverRole[];
  expiresInMs: number;
}

export interface ApprovalRecord {
  approvalId: string;
  actionId: RemediationActionId;
  approverId: string;
  approverRole: ApproverRole;
  decision: 'approved' | 'rejected' | 'withdrawn';
  reason: string;
  decidedAt: string;
  expiresAt: string;
}

export interface RemediationActionPlan {
  actionId: RemediationActionId;
  type: RemediationActionType;
  title: string;
  intendedOutcome: string;
  affectedResources: string[];
  prerequisites: string[];
  requiredRoles: ApproverRole[];
  approvalPolicy: ApprovalPolicy;
  expectedRisks: string;
  verificationCriteria: string;
  rollbackGuidance: string;
  highImpact: boolean;
  mandatory: boolean;
  parameters?: Record<string, string | number | boolean>;
}

export interface RemediationPlan {
  planId: string;
  incidentId: IncidentId;
  createdBy: string;
  createdAt: string;
  actions: RemediationActionPlan[];
}

export type ExecutionStatus = 'succeeded' | 'partial_failure' | 'failed';

export interface RemediationExecutionResult {
  executionId: string;
  actionId: RemediationActionId;
  idempotencyKey: string;
  status: ExecutionStatus;
  executedBy: string;
  executedAt: string;
  inputsSanitized: Record<string, string | number | boolean>;
  outputs: string[];
  failedTargets?: string[];
  error?: string;
}

export type VerificationOutcome = 'successful' | 'failed' | 'inconclusive';

export interface RemediationVerificationResult {
  verificationId: string;
  actionId: RemediationActionId;
  outcome: VerificationOutcome;
  expectedOutcome: string;
  observedOutcome: string;
  verifiedBy: string;
  verifiedAt: string;
  evidenceRefs: string[];
  notes: string;
}

export interface IncidentTimelineEntry {
  sequence: number;
  timestamp: string;
  actorId: string;
  action: string;
  fromStatus?: IncidentStatus;
  toStatus?: IncidentStatus;
  details: string;
}

export type ClosureOutcome = 'resolved' | 'accepted_residual_risk';

export interface IncidentClosure {
  outcome: ClosureOutcome;
  closedBy: string;
  closedAt: string;
  rationale: string;
  acceptedRiskApprover?: string;
}

export interface Incident {
  incidentId: IncidentId;
  title: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  priority: IncidentPriority;
  classificationRationale: string;
  status: IncidentStatus;
  assignedTeam: string;
  owner: string;
  sourceAlertIds: string[];
  sourceAlerts: SourceAlertSummary[];
  tasks: InvestigationTask[];
  correlatedEvidence?: EvidenceCorrelationResult;
  remediationPlan?: RemediationPlan;
  approvals: ApprovalRecord[];
  executions: RemediationExecutionResult[];
  verifications: RemediationVerificationResult[];
  closure?: IncidentClosure;
  timeline: IncidentTimelineEntry[];
  createdAt: string;
  updatedAt: string;
  safeguardNotice: string;
}

export interface IncidentReport {
  incidentId: IncidentId;
  generatedAt: string;
  title: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  priority: IncidentPriority;
  status: IncidentStatus;
  owner: string;
  assignedTeam: string;
  sourceAlertIds: string[];
  tasksSummary: { total: number; completed: number; cancelled: number; open: number };
  evidenceCount: number;
  missingOrInaccessibleEvidenceCount: number;
  remediationSummary: {
    plannedActions: number;
    executions: number;
    verificationsPassed: number;
    verificationsFailed: number;
  };
  closure?: IncidentClosure;
  timeline: IncidentTimelineEntry[];
  safeguardNotice: string;
}
