/** Synthetic fixtures. No real accounts, transactions or customer data. */
import { Actor, AppealConfig, AppealReviewer, EvidenceRef, ReviewDecision } from './types';

export const config: AppealConfig = {
  appealableOutcomes: ['rejected', 'approved', 'additional_evidence_requested'],
  permittedGrounds: ['new_information', 'incorrect_interpretation', 'evidence_handling_error'],
  submissionWindowDays: 14,
  reviewPeriodDays: 10,
  groundsRequiringEvidence: ['new_information'],
  submitterRoles: ['case_representative'],
  allowDuplicateActiveAppeals: false,
  allowReappealWithNewEvidence: true,
  lateExceptionRoles: ['compliance_lead'],
  reviewerRole: 'appeal_reviewer',
  qualificationsByCategory: { payment: ['payments'] },
  prohibitOriginalReviewer: true,
  overridableRules: ['original_reviewer', 'qualification'],
  overrideRoles: ['compliance_lead'],
  assignerRoles: ['compliance_lead'],
  closerRoles: ['compliance_lead'],
};

export const originalEvidence: EvidenceRef = {
  evidenceId: 'ev-original',
  revisionId: '1',
  kind: 'original',
};

export const newEvidence: EvidenceRef = {
  evidenceId: 'ev-new',
  revisionId: '1',
  kind: 'supporting',
};

export function makeDecision(
  decisionId: string,
  overrides: Partial<ReviewDecision> = {},
): ReviewDecision {
  return {
    decisionId,
    workflowId: `wf-${decisionId}`,
    network: 'testnet',
    category: 'payment',
    outcome: 'rejected',
    conditions: [],
    reasoning: 'Remediation evidence did not show the payment destination.',
    reviewerId: 'reviewer-original',
    subjectId: 'subject-1',
    completedAt: '2026-12-01T00:00:00.000Z',
    evidence: [originalEvidence],
    verificationIds: ['ver-destination', 'ver-amount'],
    ...overrides,
  };
}

function reviewer(reviewerId: string): AppealReviewer {
  return {
    reviewerId,
    roles: ['appeal_reviewer'],
    qualifications: ['payments'],
    conflicts: { subjectIds: [], decisionIds: [] },
  };
}

export const reviewers: AppealReviewer[] = [
  reviewer('reviewer-independent'),
  reviewer('reviewer-second'),
  reviewer('reviewer-original'),
  { ...reviewer('reviewer-conflicted'), conflicts: { subjectIds: ['subject-1'], decisionIds: [] } },
];

export const submitter: Actor = { actorId: 'subject-1', roles: [] };
export const lead: Actor = { actorId: 'lead-1', roles: ['compliance_lead'] };
export const independent: Actor = { actorId: 'reviewer-independent', roles: ['appeal_reviewer'] };
