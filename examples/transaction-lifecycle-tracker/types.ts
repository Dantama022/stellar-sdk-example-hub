export type LifecycleState =
  | 'draft'
  | 'preflight_pending'
  | 'preflight_passed'
  | 'preflight_failed'
  | 'simulation_pending'
  | 'simulation_passed'
  | 'simulation_failed'
  | 'awaiting_approval'
  | 'approval_rejected'
  | 'awaiting_signatures'
  | 'ready_for_submission'
  | 'submitted'
  | 'confirmed'
  | 'failed'
  | 'expired'
  | 'unknown';

export interface LifecycleTransitionRecord {
  fromState: LifecycleState;
  toState: LifecycleState;
  timestamp: string;
  actor: string;
  transactionFingerprint: string;
  evidenceRef?: string;
  message?: string;
}

export interface TrackedTransactionMetadata {
  envelopeType: 'transaction' | 'fee_bump';
  transactionHash: string;
  envelopeFingerprint: string;
  networkPassphrase: string;
  networkId: string;
  sourceAccount: string;
  feeStroops: string;
  operationTypes: string[];
  timeBounds?: {
    minTime: string;
    maxTime: string;
  };
}

export interface PreflightRecord {
  status: 'passed' | 'failed';
  evaluatedAt: string;
  envelopeFingerprint: string;
  summary: string;
  issues: string[];
}

export interface SimulationRecord {
  status: 'passed' | 'failed' | 'unavailable';
  simulatedAt: string;
  envelopeFingerprint: string;
  minResourceFeeStroops?: string;
  cpuInstructions?: string;
  memBytes?: string;
  diagnostics?: string;
}

export interface ApprovalAndSignatureStatus {
  applicationApprovalsReceived: number;
  applicationApprovalsRequired: number;
  applicationApproved: boolean;
  applicationRejected: boolean;
  stellarWeightCollected: number;
  stellarWeightRequired: number;
  signaturesReady: boolean;
  envelopeFingerprint: string;
}

export interface SubmissionAttempt {
  attemptNumber: number;
  submittedAt: string;
  idempotencyKey: string;
  status: 'accepted' | 'rejected' | 'error';
  retryable: boolean;
  transactionHash?: string;
  networkResponseSummary: string;
}

export interface ConfirmationOutcome {
  status: 'pending' | 'confirmed' | 'failed' | 'timeout' | 'lookup_error';
  checkedAt: string;
  ledger?: number;
  operationResultsSummary?: string[];
  errorMessage?: string;
}

export interface LifecycleReport {
  transaction: TrackedTransactionMetadata;
  currentState: LifecycleState;
  transitions: LifecycleTransitionRecord[];
  preflight: PreflightRecord | null;
  simulation: SimulationRecord | null;
  approvalAndSignatures: ApprovalAndSignatureStatus | null;
  submissionAttempts: SubmissionAttempt[];
  confirmation: ConfirmationOutcome | null;
  outstandingRequirements: string[];
  errors: string[];
  generatedAt: string;
}
