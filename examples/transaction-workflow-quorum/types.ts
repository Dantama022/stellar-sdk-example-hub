/**
 * Types for transaction workflow quorum and worker coordination (ISSUE-489).
 * Enables multiple independent workers to coordinate decisions before executing sensitive workflows.
 */

/** Worker registration and identity */
export interface WorkerRegistration {
  /** Unique worker identifier */
  workerId: string;

  /** Worker role or group */
  role: string;

  /** Identity reference (e.g., public key hash, certificate ID) */
  identityRef: string;

  /** Worker availability status */
  status: 'active' | 'inactive' | 'suspended';

  /** Registration timestamp */
  registeredAt: string;

  /** Last activity timestamp */
  lastActivityAt: string;

  /** Optional metadata */
  metadata?: Record<string, unknown>;
}

/** Worker response to a workflow decision request */
export type WorkerResponse = 'APPROVED' | 'REJECTED' | 'ABSTAINED' | 'TIMED_OUT' | 'INVALID';

/** Quorum decision state */
export type QuorumDecision =
  | 'QUORUM_REACHED'
  | 'QUORUM_REJECTED'
  | 'QUORUM_PENDING'
  | 'QUORUM_EXPIRED'
  | 'QUORUM_UNAVAILABLE';

/** Rejection policy for quorum evaluation */
export type RejectionPolicy =
  | 'any_rejection_fails' // Single rejection blocks quorum
  | 'majority_rejection_fails' // Majority must reject to block
  | 'threshold_rejection_fails'; // Specific rejection count blocks

/** Quorum configuration for a workflow */
export interface QuorumConfig {
  /** Workflow ID */
  workflowId: string;

  /** Required approval count to reach quorum */
  requiredApprovals: number;

  /** Minimum participating workers (excluding abstentions and timeouts) */
  minParticipation: number;

  /** Response deadline (ISO 8601 timestamp) */
  deadline: string;

  /** Rejection policy */
  rejectionPolicy: RejectionPolicy;

  /** Rejection threshold for threshold-based policy */
  rejectionThreshold?: number;

  /** Eligible worker IDs (empty = all active workers eligible) */
  eligibleWorkers?: string[];

  /** Eligible worker roles */
  eligibleRoles?: string[];

  /** Allow worker replacement if unavailable */
  allowReplacement: boolean;
}

/** Individual worker response record */
export interface WorkerResponseRecord {
  /** Response ID */
  responseId: string;

  /** Worker ID */
  workerId: string;

  /** Workflow action ID this response applies to */
  actionId: string;

  /** Worker's decision */
  response: WorkerResponse;

  /** Response timestamp */
  timestamp: string;

  /** Reason for decision (optional) */
  reason?: string;

  /** Evidence or references supporting the decision */
  evidence?: string[];

  /** Response metadata */
  metadata?: Record<string, unknown>;
}

/** Quorum evaluation session */
export interface QuorumSession {
  /** Session ID */
  sessionId: string;

  /** Workflow ID */
  workflowId: string;

  /** Workflow action ID */
  actionId: string;

  /** Transaction payload fingerprint (binds approvals to specific transaction) */
  transactionFingerprint?: string;

  /** Quorum configuration */
  config: QuorumConfig;

  /** Collected responses */
  responses: WorkerResponseRecord[];

  /** Session creation timestamp */
  createdAt: string;

  /** Session expiration timestamp */
  expiresAt: string;

  /** Current quorum decision */
  decision: QuorumDecision;

  /** Final decision timestamp (when reached or expired) */
  decidedAt?: string;
}

/** Quorum evaluation result */
export interface QuorumEvaluationResult {
  /** Session ID */
  sessionId: string;

  /** Current decision */
  decision: QuorumDecision;

  /** Total responses received */
  totalResponses: number;

  /** Approval count */
  approvals: number;

  /** Rejection count */
  rejections: number;

  /** Abstention count */
  abstentions: number;

  /** Timeout count */
  timeouts: number;

  /** Invalid response count */
  invalid: number;

  /** Whether required approval threshold is met */
  thresholdMet: boolean;

  /** Whether minimum participation requirement is met */
  participationMet: boolean;

  /** Whether rejection policy blocks the decision */
  rejectionBlocks: boolean;

  /** Explanation of decision */
  explanation: string;

  /** Missing workers (expected but no response) */
  missingWorkers: string[];
}

/** Worker eligibility check result */
export interface WorkerEligibilityResult {
  /** Whether worker is eligible */
  eligible: boolean;

  /** Reason for ineligibility */
  reason?:
    | 'not_registered'
    | 'inactive'
    | 'suspended'
    | 'not_in_eligible_list'
    | 'role_not_eligible'
    | 'already_responded';
}

/** Response validation result */
export interface ResponseValidationResult {
  /** Whether response is valid */
  valid: boolean;

  /** Reason for invalidity */
  reason?:
    | 'worker_not_eligible'
    | 'duplicate_response'
    | 'conflicting_response'
    | 'deadline_passed'
    | 'session_not_found'
    | 'session_expired'
    | 'invalid_fingerprint';

  /** Details */
  details?: string;
}

/** Workflow authorization check */
export interface WorkflowAuthorizationCheck {
  /** Whether workflow is authorized to proceed */
  authorized: boolean;

  /** Quorum decision */
  quorumDecision: QuorumDecision;

  /** Whether transaction payload matches approved fingerprint */
  fingerprintMatch: boolean;

  /** Explanation */
  explanation: string;

  /** Authorization timestamp */
  timestamp: string;
}

/** Quorum audit event */
export interface QuorumAuditEvent {
  /** Event timestamp */
  timestamp: string;

  /** Event type */
  eventType:
    | 'worker_registered'
    | 'worker_deactivated'
    | 'quorum_created'
    | 'response_received'
    | 'response_rejected'
    | 'worker_timeout'
    | 'quorum_reached'
    | 'quorum_rejected'
    | 'quorum_expired'
    | 'authorization_granted'
    | 'authorization_denied';

  /** Session ID (if applicable) */
  sessionId?: string;

  /** Workflow ID */
  workflowId?: string;

  /** Worker ID */
  workerId?: string;

  /** Event details */
  details: Record<string, unknown>;
}

/** Timeout handling configuration */
export interface TimeoutConfig {
  /** Whether to treat timeouts as abstentions */
  treatAsAbstention: boolean;

  /** Whether to allow extension of deadline */
  allowExtension: boolean;

  /** Maximum extension duration in milliseconds */
  maxExtensionMs?: number;
}

/** Worker replacement policy */
export interface ReplacementPolicy {
  /** Whether replacement is allowed */
  allowed: boolean;

  /** Maximum replacements per session */
  maxReplacements?: number;

  /** Whether replacement inherits original worker's vote */
  inheritVote: boolean;
}

/** Storage interface for worker registrations */
export interface WorkerRegistry {
  /** Register a worker */
  register(worker: WorkerRegistration): Promise<void>;

  /** Get worker by ID */
  get(workerId: string): Promise<WorkerRegistration | null>;

  /** Update worker status */
  updateStatus(workerId: string, status: WorkerRegistration['status']): Promise<void>;

  /** Update worker last activity */
  updateActivity(workerId: string): Promise<void>;

  /** List all workers */
  listAll(): Promise<WorkerRegistration[]>;

  /** List workers by status */
  listByStatus(status: WorkerRegistration['status']): Promise<WorkerRegistration[]>;

  /** List workers by role */
  listByRole(role: string): Promise<WorkerRegistration[]>;

  /** Check if worker exists */
  exists(workerId: string): Promise<boolean>;
}

/** Storage interface for quorum sessions */
export interface QuorumStore {
  /** Save or update a session */
  save(session: QuorumSession): Promise<void>;

  /** Load a session */
  load(sessionId: string): Promise<QuorumSession | null>;

  /** Load session by workflow action */
  loadByAction(workflowId: string, actionId: string): Promise<QuorumSession | null>;

  /** Add response to session */
  addResponse(sessionId: string, response: WorkerResponseRecord): Promise<void>;

  /** Update session decision */
  updateDecision(sessionId: string, decision: QuorumDecision, decidedAt: string): Promise<void>;

  /** List all sessions */
  listAll(): Promise<QuorumSession[]>;

  /** List sessions by workflow */
  listByWorkflow(workflowId: string): Promise<QuorumSession[]>;

  /** List sessions by decision status */
  listByDecision(decision: QuorumDecision): Promise<QuorumSession[]>;
}

/** Storage interface for quorum audit logs */
export interface QuorumAuditStore {
  /** Record an audit event */
  record(event: QuorumAuditEvent): Promise<void>;

  /** Query events by session */
  queryBySession(sessionId: string): Promise<QuorumAuditEvent[]>;

  /** Query events by workflow */
  queryByWorkflow(workflowId: string): Promise<QuorumAuditEvent[]>;

  /** Query events by worker */
  queryByWorker(workerId: string): Promise<QuorumAuditEvent[]>;

  /** Query events by type */
  queryByType(eventType: QuorumAuditEvent['eventType']): Promise<QuorumAuditEvent[]>;

  /** Query events in time range */
  queryByTimeRange(startTime: string, endTime: string): Promise<QuorumAuditEvent[]>;
}
