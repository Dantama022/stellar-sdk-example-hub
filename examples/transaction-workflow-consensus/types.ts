/**
 * Types for transaction workflow consensus decision and conflict resolution (ISSUE-490).
 * Coordinates distributed workers to resolve conflicting execution decisions.
 */

/** Worker evaluation outcome */
export type EvaluationOutcome = 'APPROVE' | 'REJECT' | 'ABSTAIN' | 'INCONCLUSIVE';

/** Final consensus decision */
export type ConsensusDecision =
  | 'AGREED'
  | 'REJECTED'
  | 'CONFLICTED'
  | 'INSUFFICIENT_RESPONSES'
  | 'REQUIRES_REVIEW'
  | 'EXPIRED';

/** Resolution strategy for conflicts */
export type ResolutionStrategy =
  | 'require_unanimous'
  | 'require_supermajority' // 2/3
  | 'require_majority' // >50%
  | 'require_minimum_agreement' // Configurable threshold
  | 'escalate_to_review';

/** Workflow action evaluation request */
export interface EvaluationRequest {
  /** Request ID */
  requestId: string;

  /** Workflow ID */
  workflowId: string;

  /** Action ID */
  actionId: string;

  /** Transaction payload fingerprint */
  transactionFingerprint: string;

  /** Policy version */
  policyVersion: string;

  /** Evaluation deadline */
  deadline: string;

  /** Required participant count */
  requiredParticipants: number;
}

/** Worker evaluation submission */
export interface WorkerEvaluation {
  /** Evaluation ID */
  evaluationId: string;

  /** Worker ID */
  workerId: string;

  /** Request ID */
  requestId: string;

  /** Worker's outcome */
  outcome: EvaluationOutcome;

  /** Policy version used */
  policyVersion: string;

  /** Transaction fingerprint evaluated */
  transactionFingerprint: string;

  /** Submission timestamp */
  timestamp: string;

  /** Reasoning */
  reasoning?: string;

  /** Evidence */
  evidence?: Record<string, unknown>;
}

/** Conflict detection result */
export interface ConflictDetection {
  /** Whether conflict exists */
  hasConflict: boolean;

  /** Conflict type */
  conflictType?:
    | 'approval_rejection_split'
    | 'stale_evaluation'
    | 'fingerprint_mismatch'
    | 'policy_version_mismatch';

  /** Conflicting evaluations */
  conflictingEvaluations: WorkerEvaluation[];

  /** Explanation */
  explanation: string;
}

/** Consensus session */
export interface ConsensusSession {
  /** Session ID */
  sessionId: string;

  /** Evaluation request */
  request: EvaluationRequest;

  /** Collected evaluations */
  evaluations: WorkerEvaluation[];

  /** Agreement threshold (0-1) */
  agreementThreshold: number;

  /** Resolution strategy */
  resolutionStrategy: ResolutionStrategy;

  /** Current decision */
  decision: ConsensusDecision;

  /** Decision timestamp */
  decidedAt?: string;

  /** Conflict detection result */
  conflict?: ConflictDetection;

  /** Created at */
  createdAt: string;

  /** Expires at */
  expiresAt: string;
}

/** Decision aggregation result */
export interface DecisionAggregation {
  /** Total evaluations */
  total: number;

  /** Approve count */
  approvals: number;

  /** Reject count */
  rejections: number;

  /** Abstain count */
  abstentions: number;

  /** Inconclusive count */
  inconclusive: number;

  /** Agreement percentage (0-1) */
  agreementPercentage: number;

  /** Primary outcome */
  primaryOutcome?: EvaluationOutcome;
}

/** Consensus evaluation result */
export interface ConsensusEvaluationResult {
  /** Session ID */
  sessionId: string;

  /** Final decision */
  decision: ConsensusDecision;

  /** Aggregation */
  aggregation: DecisionAggregation;

  /** Conflict detection */
  conflict: ConflictDetection;

  /** Agreement threshold met */
  thresholdMet: boolean;

  /** Participation sufficient */
  participationSufficient: boolean;

  /** Explanation */
  explanation: string;

  /** Manual review required */
  requiresManualReview: boolean;
}

/** Consensus audit event */
export interface ConsensusAuditEvent {
  /** Timestamp */
  timestamp: string;

  /** Event type */
  eventType:
    | 'session_created'
    | 'evaluation_submitted'
    | 'evaluation_rejected'
    | 'conflict_detected'
    | 'decision_reached'
    | 'decision_expired'
    | 'manual_review_requested';

  /** Session ID */
  sessionId: string;

  /** Details */
  details: Record<string, unknown>;
}

/** Storage interfaces */
export interface ConsensusStore {
  save(session: ConsensusSession): Promise<void>;
  load(sessionId: string): Promise<ConsensusSession | null>;
  loadByRequest(requestId: string): Promise<ConsensusSession | null>;
  addEvaluation(sessionId: string, evaluation: WorkerEvaluation): Promise<void>;
  updateDecision(sessionId: string, decision: ConsensusDecision, decidedAt: string): Promise<void>;
  listAll(): Promise<ConsensusSession[]>;
}

export interface ConsensusAuditStore {
  record(event: ConsensusAuditEvent): Promise<void>;
  queryBySession(sessionId: string): Promise<ConsensusAuditEvent[]>;
}
