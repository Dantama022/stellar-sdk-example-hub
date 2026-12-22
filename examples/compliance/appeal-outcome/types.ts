/**
 * Models for applying finalized appeal outcomes to application records (ISSUE-539).
 *
 * Nothing here submits, reverses or modifies a Stellar transaction. Confirmed
 * ledger history is immutable; only application compliance records change.
 */
import { Actor, Appeal, ReviewDecision, ReviewOutcome } from '../appeals/types';

export type ImplementationOutcome =
  'upheld' | 'overturned' | 'modified' | 'returned_for_revalidation';

export type DecisionState = ReviewOutcome | 'pending_revalidation';

/** `AppealWorkflow` from `../appeals` satisfies this. Both methods throw when unknown. */
export interface AppealSource {
  getAppeal(appealId: string): Appeal;
  getDecision(decisionId: string): ReviewDecision;
}

export interface DecisionRevision {
  revisionId: string;
  decisionId: string;
  number: number;
  state: DecisionState;
  conditions: string[];
  previousRevisionId: string | null;
  appealId: string | null;
  reason: string;
  createdAt: string;
  createdBy: string;
}

export type RecordType =
  | 'finding'
  | 'verification_requirement'
  | 'revalidation_task'
  | 'review_request'
  | 'evidence_reference'
  | 'decision_report'
  | 'remediation_action';

export type RecordStatus =
  | 'open'
  | 'current'
  | 'resolved'
  | 'needs_review'
  | 'revalidation_required'
  | 'pending_generation'
  | 'superseded'
  | 'voided';

export interface DownstreamRecord {
  recordId: string;
  type: RecordType;
  decisionId: string;
  decisionRevisionId: string;
  status: RecordStatus;
  verificationId?: string;
  evidenceId?: string;
}

export interface ImplementationStep {
  stepId: string;
  kind: 'create_revision' | 'create_record' | 'update_record';
  targetId: string;
  revision?: DecisionRevision;
  before?: DownstreamRecord;
  after?: DownstreamRecord;
  status: 'pending' | 'applied' | 'failed' | 'compensated' | 'compensation_skipped';
  appliedAt?: string;
}

export type ExecutionStatus = 'in_progress' | 'completed' | 'partial' | 'failed' | 'compensated';

export interface ImplementationExecution {
  operationId: string;
  appealId: string;
  decisionId: string;
  outcome: ImplementationOutcome;
  status: ExecutionStatus;
  originalRevisionId: string;
  revisedRevisionId: string | null;
  affectedVerificationIds: string[];
  requestedBy: string;
  steps: ImplementationStep[];
  events: Array<{ at: string; actorId: string; message: string }>;
}

export interface ImplementationRequest {
  appealId: string;
  decisionId: string;
  /** The revision the caller believes is active; guards against concurrent change. */
  expectedRevisionId: string;
  actor: Actor;
}

export interface ImplementationConfig {
  implementerRoles: string[];
  recoveryRoles: string[];
  /** How each outcome maps to the next decision state. */
  stateMapping: Record<
    ImplementationOutcome,
    'unchanged' | 'effective_outcome' | 'pending_revalidation'
  >;
  permittedTransitions: Record<DecisionState, DecisionState[]>;
}

export interface ConsistencyIssue {
  code:
    | 'stale_revision_reference'
    | 'unknown_revision_reference'
    | 'missing_revalidation_task'
    | 'conflicting_active_decision'
    | 'unapplied_change';
  targetId: string;
  explanation: string;
}

export interface ConsistencyResult {
  consistent: boolean;
  activeRevisionId: string;
  issues: ConsistencyIssue[];
  /** Expected open work; not an inconsistency. */
  unresolvedDependencies: string[];
}
