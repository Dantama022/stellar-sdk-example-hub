/**
 * Models for the compliance decision lifecycle audit (ISSUE-540).
 *
 * An application-level audit tool, not a Stellar protocol feature. No network
 * access is needed for any operation here.
 */

export type LifecycleState =
  | 'created'
  | 'verification_complete'
  | 'evidence_review'
  | 'approved'
  | 'rejected'
  | 'revalidation_required'
  | 'appeal_submitted'
  | 'appeal_under_review'
  | 'appeal_resolved'
  | 'outcome_implemented'
  | 'closed';

export type LifecycleEventType =
  | 'decision_created'
  | 'initial_verification'
  | 'evidence_review'
  | 'human_approval'
  | 'revalidation'
  | 'appeal_submission'
  | 'appeal_reconsideration'
  | 'appeal_withdrawal'
  | 'outcome_implementation'
  | 'closure'
  | 'correction';

export interface EvidenceRevisionRef {
  evidenceId: string;
  revisionId: string;
}

export interface EventReferences {
  evidence?: EvidenceRevisionRef[];
  appealId?: string;
  workflowId?: string;
  transactionHash?: string;
}

/** What a caller records. Ordering and digests are assigned by the store. */
export interface LifecycleEventInput {
  eventId: string;
  decisionId: string;
  type: LifecycleEventType;
  previousState: LifecycleState | null;
  resultingState: LifecycleState;
  timestamp: string;
  actorId: string;
  references?: EventReferences;
  metadata?: Record<string, string>;
  /** Required for `correction` events and forbidden otherwise. */
  correctsEventId?: string;
}

export interface LifecycleEvent extends LifecycleEventInput {
  /** Monotonic per decision, starting at 1. This, not the timestamp, orders events. */
  sequence: number;
  previousDigest: string | null;
  digest: string;
}

export interface DecisionRecord {
  decisionId: string;
  state: LifecycleState;
  sequence: number;
  headDigest: string;
}

export interface StateTransition {
  eventId: string;
  sequence: number;
  from: LifecycleState | null;
  to: LifecycleState;
  at: string;
}

export interface TransitionRule {
  type: Exclude<LifecycleEventType, 'correction'>;
  from: Array<LifecycleState | null>;
  to: LifecycleState[];
}

export interface RejectedEvent {
  eventId: string;
  decisionId: string;
  reason: string;
}

export interface StateSnapshot {
  decisionId: string;
  sequence: number;
  state: LifecycleState;
}

/** A head recorded somewhere the event store's writer cannot change. */
export interface TrustedAnchor {
  sequence: number;
  digest: string;
}

/** Read side shared by the store and by queries over exported histories. */
export interface EventReader {
  decisionIds(): string[];
  events(decisionId: string): LifecycleEvent[];
}
