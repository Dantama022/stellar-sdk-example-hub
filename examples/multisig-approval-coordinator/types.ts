export type ParticipantRole = 'approver' | 'reviewer' | 'observer';

export interface WorkflowParticipant {
  id: string;
  role: ParticipantRole;
  displayName?: string;
  canApprove: boolean;
}

export interface ApprovalWorkflowConfig {
  version: string;
  name: string;
  sourceAccounts: string[];
  participants: WorkflowParticipant[];
  requiredApprovals: number;
  expirationSeconds?: number;
  allowedNetworks: string[];
}

export interface AccountSignerInfo {
  publicKey: string;
  weight: number;
}

export interface AccountAuthConfig {
  accountId: string;
  signers: AccountSignerInfo[];
  thresholds: {
    low: number;
    med: number;
    high: number;
  };
}

export interface InspectedAuthTransaction {
  envelopeType: 'transaction' | 'fee_bump';
  transactionHash: string;
  envelopeFingerprint: string;
  networkPassphrase: string;
  networkId: string;
  sourceAccount: string;
  feeStroops: string;
  operationTypes: string[];
  requiredThresholdLevel: 'low' | 'med' | 'high';
  requiredWeight: number | null;
  availableSigners: AccountSignerInfo[];
  envelopeXdr: string;
}

export type ApprovalDecisionType = 'approve' | 'reject' | 'withdraw';

export interface ParticipantDecision {
  participantId: string;
  decision: ApprovalDecisionType;
  decidedAt: string;
  comment?: string;
  envelopeFingerprint: string;
}

export interface ApprovalRequest {
  requestId: string;
  transactionHash: string;
  envelopeFingerprint: string;
  networkPassphrase: string;
  networkId: string;
  sourceAccount: string;
  policyVersion: string;
  summary: string;
  createdAt: string;
  expiresAt?: string;
  decisions: ParticipantDecision[];
}

export interface SignatureValidationItem {
  signerPublicKey: string;
  signatureBase64: string;
  valid: boolean;
  authorized: boolean;
  weight: number;
  duplicate: boolean;
  reason: string;
}

export interface SignatureValidationSummary {
  envelopeFingerprint: string;
  networkPassphrase: string;
  totalSubmitted: number;
  validAuthorizedWeight: number;
  requiredWeight: number | null;
  satisfied: boolean;
  missingSigners: string[];
  items: SignatureValidationItem[];
}

export type ReadinessState =
  | 'pending_approval'
  | 'rejected'
  | 'approval_complete'
  | 'awaiting_signatures'
  | 'ready_for_submission'
  | 'expired'
  | 'invalid';

export interface ReadinessEvaluation {
  state: ReadinessState;
  applicationApprovalSatisfied: boolean;
  stellarSignatureAuthSatisfied: boolean;
  envelopeMatchesApproved: boolean;
  networkMatches: boolean;
  expired: boolean;
  approvalsReceived: number;
  approvalsRequired: number;
  validAuthorizedWeight: number;
  requiredWeight: number | null;
  outstandingRequirements: string[];
}

export interface ApprovalAuditReport {
  requestId: string;
  transactionHash: string;
  envelopeFingerprint: string;
  networkId: string;
  sourceAccount: string;
  policyVersion: string;
  generatedAt: string;
  decisions: ParticipantDecision[];
  signatureValidation: SignatureValidationSummary;
  readiness: ReadinessEvaluation;
  disclaimer: string;
}
