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

export type RetentionDurationUnit = 'hours' | 'days' | 'months' | 'years';
export type PolicyStatus = 'draft' | 'active' | 'superseded';
export type RetentionStartDateBasis =
  | 'created_at'
  | 'observed_at'
  | 'policy_effective_date'
  | 'missing_timestamp';

export interface DeletionEligibilityRequirements {
  requiresExpiration: boolean;
  requiresNoActiveLegalHold: boolean;
  requiresAuthorization: boolean;
  authorizedRoles: string[];
}

export interface RetentionPolicy {
  policyId: string;
  policyName: string;
  description: string;
  evidenceCategory: EvidenceCategory;
  retentionDuration: number;
  retentionDurationUnit: RetentionDurationUnit;
  policyEffectiveDate: string;
  policyVersion: string;
  policyStatus: PolicyStatus;
  deletionEligibilityRequirements: DeletionEligibilityRequirements;
}

export interface RetentionEvidenceInput {
  evidenceId: string;
  evidenceCategory: EvidenceCategory;
  networkIdentifier?: string;
  accountRefs?: string[];
  transactionHash?: string;
  createdAt?: string | null;
  observedAt?: string | null;
}

export interface RetentionDateCalculation {
  evidenceId: string;
  policyId: string;
  policyVersion: string;
  originalCreatedAt?: string | null;
  originalObservedAt?: string | null;
  retentionStartDate?: string;
  expirationDate?: string;
  startDateBasis: RetentionStartDateBasis;
  calculable: boolean;
  explanation: string;
}

export interface RetentionAssignment {
  assignmentId: string;
  evidenceId: string;
  policyId: string;
  policyVersion: string;
  retentionStartDate: string;
  expirationDate: string;
  calculatedAt: string;
  startDateBasis: RetentionStartDateBasis;
  frozen: true;
  reassignmentReason?: string;
}

export type LegalHoldStatus = 'draft' | 'active' | 'released';

export interface LegalHoldHistoryEntry {
  eventId: string;
  eventType: 'created' | 'activated' | 'released';
  timestamp: string;
  actorId: string;
  reason: string;
  metadata?: Record<string, unknown>;
}

export interface LegalHold {
  holdId: string;
  reason: string;
  status: LegalHoldStatus;
  createdAt: string;
  createdBy: string;
  authorization: {
    caseId?: string;
    approver: string;
    approvalReference: string;
  };
  evidenceIds: string[];
  accountRefs: string[];
  transactionHashes: string[];
  activatedAt?: string;
  releasedAt?: string;
  releasedBy?: string;
  releaseReason?: string;
  history: LegalHoldHistoryEntry[];
}

export interface DeletionRequest {
  requestId: string;
  evidenceId: string;
  requestedBy: string;
  requesterRole: string;
  requestedAt: string;
  reason: string;
  authorizationReference?: string;
}

export interface DeletionEvaluation {
  requestId: string;
  evidenceId: string;
  evaluatedAt: string;
  isExpired: boolean;
  expirationDate?: string;
  eligibleForDeletion: boolean;
  blockingReasons: string[];
  applicableHoldIds: string[];
  requiredAuthorization: boolean;
  policyRequirements: DeletionEligibilityRequirements;
  decision: 'approved' | 'denied' | 'requires_authorization';
  explanation: string;
}

export type RetentionDecisionKind =
  | 'policy_applied'
  | 'policy_superseded'
  | 'assignment_frozen'
  | 'expiration_checked'
  | 'hold_created'
  | 'hold_activated'
  | 'hold_released'
  | 'deletion_approved'
  | 'deletion_denied'
  | 'deletion_executed';

export interface RetentionDecision {
  decisionId: string;
  timestamp: string;
  actorId: string;
  kind: RetentionDecisionKind;
  evidenceId?: string;
  holdId?: string;
  policyId?: string;
  details: string;
}
