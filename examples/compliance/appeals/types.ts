/**
 * Models for the compliance review decision appeal workflow (ISSUE-537).
 *
 * This is an application-level governance workflow, not a Stellar protocol feature.
 * An appeal outcome never changes ledger history and never proves that a technical
 * verification succeeded.
 */

export type Clock = () => string;

/** Roles are supplied by the calling application; no identity service is consulted. */
export interface Actor {
  actorId: string;
  roles: string[];
}

export type ReviewOutcome = 'approved' | 'rejected' | 'additional_evidence_requested';

export interface EvidenceRef {
  evidenceId: string;
  revisionId: string;
  kind: 'original' | 'supporting' | 'corrected';
  /** Revision this one corrects. Required when kind is `corrected`. */
  supersedesRevisionId?: string;
}

/** A previously completed review decision. Never mutated by this workflow. */
export interface ReviewDecision {
  decisionId: string;
  workflowId: string;
  transactionHash?: string;
  network: string;
  category: string;
  outcome: ReviewOutcome;
  conditions: string[];
  reasoning: string;
  reviewerId: string;
  /** Party the decision is about. */
  subjectId: string;
  completedAt?: string;
  evidence: EvidenceRef[];
  /** Technical verification results this decision relied on. */
  verificationIds: string[];
}

export type AppealGround =
  'new_information' | 'incorrect_interpretation' | 'evidence_handling_error' | 'procedural_error';

export type AppealStatus =
  | 'submitted'
  | 'eligibility_check'
  | 'accepted'
  | 'rejected_as_ineligible'
  | 'under_review'
  | 'additional_evidence_requested'
  | 'upheld'
  | 'overturned'
  | 'modified'
  | 'returned_for_verification'
  | 'withdrawn'
  | 'closed';

export type AppealOutcome = 'upheld' | 'overturned' | 'modified' | 'returned_for_verification';

export interface LateExceptionRequest {
  reason: string;
  approvedBy: Actor;
}

export interface AppealSubmission {
  decisionId: string;
  grounds: AppealGround[];
  explanation: string;
  evidence: EvidenceRef[];
  submittedBy: Actor;
  lateException?: LateExceptionRequest;
}

export type ReviewerRule = 'original_reviewer' | 'conflict_of_interest' | 'role' | 'qualification';

export interface AppealReviewer {
  reviewerId: string;
  roles: string[];
  qualifications: string[];
  conflicts: { subjectIds: string[]; decisionIds: string[] };
}

export interface ReviewerAssignment {
  reviewerId: string;
  assignedBy: string;
  assignedAt: string;
  endedAt?: string;
  endReason?: string;
  override?: { reason: string; bypassedRules: ReviewerRule[] };
}

export interface EligibilityCheck {
  rule: string;
  passed: boolean;
  explanation: string;
}

export interface EligibilityResult {
  eligible: boolean;
  lateExceptionApplied: boolean;
  checkedAt: string;
  checks: EligibilityCheck[];
}

export interface StatusHistoryEntry {
  from: AppealStatus | null;
  to: AppealStatus;
  actorId: string;
  at: string;
  reason: string;
}

export interface ReconsiderationInput {
  outcome: AppealOutcome | 'additional_evidence_requested';
  reason: string;
  evidence: EvidenceRef[];
  /** Required for `overturned`; optional for `modified`. */
  revisedOutcome?: ReviewOutcome;
  /** New condition set for `modified`. */
  revisedConditions?: string[];
  /** Verification results to revalidate. Defaults depend on the outcome. */
  affectedVerificationIds?: string[];
}

export interface ReconsiderationDecision extends ReconsiderationInput {
  appealId: string;
  originalDecisionId: string;
  reviewerId: string;
  decidedAt: string;
}

export interface DownstreamTask {
  taskId: string;
  type: 'revalidate_verification' | 'renewed_verification' | 'update_decision_record';
  decisionId: string;
  verificationId?: string;
  createdAt: string;
  status: 'open';
}

export interface AppealImpact {
  originalOutcome: ReviewOutcome;
  effectiveOutcome: ReviewOutcome;
  effectiveConditions: string[];
  changesEffectiveDecision: boolean;
  verificationIdsToRevalidate: string[];
  /** Always constant: an appeal outcome is not a technical verification. */
  technicalVerification: 'not_established_by_appeal';
}

export interface Appeal {
  appealId: string;
  decisionId: string;
  grounds: AppealGround[];
  explanation: string;
  evidence: EvidenceRef[];
  submittedBy: string;
  submittedAt: string;
  status: AppealStatus;
  history: StatusHistoryEntry[];
  lateException?: LateExceptionRequest;
  eligibility?: EligibilityResult;
  assignments: ReviewerAssignment[];
  reconsiderations: ReconsiderationDecision[];
  reviewDueAt?: string;
  finalOutcome?: AppealOutcome;
  impact?: AppealImpact;
  downstreamTasks: DownstreamTask[];
}

/** All periods, grounds and roles are organisational choices; none are legal defaults. */
export interface AppealConfig {
  appealableOutcomes: ReviewOutcome[];
  permittedGrounds: AppealGround[];
  submissionWindowDays: number;
  reviewPeriodDays: number;
  groundsRequiringEvidence: AppealGround[];
  /** The decision subject may always submit; these roles may also submit. */
  submitterRoles: string[];
  allowDuplicateActiveAppeals: boolean;
  allowReappealWithNewEvidence: boolean;
  lateExceptionRoles: string[];
  reviewerRole: string;
  qualificationsByCategory: Record<string, string[]>;
  prohibitOriginalReviewer: boolean;
  overridableRules: ReviewerRule[];
  overrideRoles: string[];
  assignerRoles: string[];
  closerRoles: string[];
}
