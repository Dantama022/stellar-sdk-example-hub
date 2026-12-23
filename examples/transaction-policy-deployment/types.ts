import { TransactionPolicy } from '../transaction-policy-engine/types';

export type DeploymentEnvironment = 'development' | 'staging' | 'production';

export type DeploymentStatus =
  | 'DRAFT'
  | 'VALIDATING'
  | 'READY'
  | 'APPROVED'
  | 'DEPLOYING'
  | 'ACTIVE'
  | 'FAILED'
  | 'ROLLED_BACK';

export interface ApprovalRequirements {
  required: boolean;
  minimumApprovals: number;
  eligibleApprovers: string[];
  enforceSeparationOfDuties: boolean;
}

export interface EnvironmentConfiguration {
  environment: DeploymentEnvironment;
  description: string;
  authorizedDeployers: string[];
  authorizedRollbackOperators: string[];
  approval: ApprovalRequirements;
  requireRegressionTests: boolean;
  requireExplicitRollbackConfirmation: boolean;
  supportedPolicySchemaVersions: string[];
  requiredRuleIds: string[];
}

export interface RegisteredPolicy {
  policyId: string;
  version: string;
  policy: TransactionPolicy;
  author: string;
  source?: string;
  registeredAt: string;
  fingerprint: string;
}

export interface PolicyApprovalDecision {
  approverId: string;
  decision: 'approved' | 'rejected';
  reason?: string;
  timestamp: string;
}

export type ApprovalStatus = 'not_required' | 'pending' | 'approved' | 'rejected';

export interface ApprovalState {
  deploymentId: string;
  policyId: string;
  policyVersion: string;
  environment: DeploymentEnvironment;
  policyAuthor: string;
  required: boolean;
  minimumApprovals: number;
  eligibleApprovers: string[];
  enforceSeparationOfDuties: boolean;
  decisions: PolicyApprovalDecision[];
  status: ApprovalStatus;
  approvedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string;
}

export interface DeploymentValidationCheck {
  id: string;
  description: string;
  passed: boolean;
  details?: string;
}

export interface DeploymentValidationReport {
  policyId: string;
  version: string;
  environment: DeploymentEnvironment;
  validatedAt: string;
  valid: boolean;
  checks: DeploymentValidationCheck[];
  errors: string[];
}

export interface DeploymentRequest {
  policyId: string;
  version: string;
  environment: DeploymentEnvironment;
  actor: string;
  expectedActiveVersion?: string | null;
  idempotencyKey?: string;
}

export interface DeploymentRecord {
  deploymentId: string;
  policyId: string;
  targetVersion: string;
  environment: DeploymentEnvironment;
  status: DeploymentStatus;
  requestedBy: string;
  requestedAt: string;
  previousActiveVersion: string | null;
  validationReport?: DeploymentValidationReport;
  approvals: PolicyApprovalDecision[];
  approvedAt?: string;
  deployedAt?: string;
  activatedAt?: string;
  failedAt?: string;
  failureReason?: string;
  rolledBackAt?: string;
  rollbackReason?: string;
  replacedDeploymentId?: string;
  isRollback: boolean;
  updatedAt: string;
}

export interface ApprovalRequest {
  approverId: string;
  decision: 'approved' | 'rejected';
  reason?: string;
}

export interface ActivePolicyConfiguration {
  environment: DeploymentEnvironment;
  policyId: string;
  version: string;
  fingerprint: string;
  deploymentId: string;
  activatedAt: string;
  previousVersion: string | null;
}

export interface RollbackRequest {
  policyId: string;
  environment: DeploymentEnvironment;
  targetVersion: string;
  actor: string;
  reason: string;
  confirmed?: boolean;
  expectedActiveVersion?: string;
  idempotencyKey?: string;
}

export interface RollbackPlan {
  policyId: string;
  environment: DeploymentEnvironment;
  targetVersion: string;
  previousActiveVersion: string;
  previousDeploymentId: string | null;
  targetPolicy: RegisteredPolicy;
  configuration: EnvironmentConfiguration;
  validationReport: DeploymentValidationReport;
}

export interface RollbackResult {
  rollbackDeployment: DeploymentRecord;
  rolledBackDeployment: DeploymentRecord | null;
  activeConfiguration: ActivePolicyConfiguration;
}

export type DeploymentAuditEventType =
  | 'DEPLOYMENT_REQUESTED'
  | 'VALIDATION_STARTED'
  | 'VALIDATION_COMPLETED'
  | 'APPROVAL_RECORDED'
  | 'DEPLOYMENT_STARTED'
  | 'DEPLOYMENT_ACTIVATED'
  | 'DEPLOYMENT_FAILED'
  | 'ROLLBACK_REQUESTED'
  | 'ROLLBACK_COMPLETED'
  | 'ROLLBACK_FAILED';

export interface DeploymentAuditEvent {
  eventId: string;
  type: DeploymentAuditEventType;
  timestamp: string;
  policyId: string;
  policyVersion: string;
  environment: DeploymentEnvironment;
  deploymentId?: string;
  actor?: string;
  details: Record<string, unknown>;
}
