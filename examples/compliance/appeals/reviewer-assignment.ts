import { AppealError } from './errors';
import { Actor, Appeal, AppealConfig, AppealReviewer, ReviewDecision, ReviewerRule } from './types';

export interface ReviewerViolation {
  /** `submitter` can never be overridden. */
  rule: ReviewerRule | 'submitter';
  explanation: string;
}

export function findReviewerViolations(
  reviewer: AppealReviewer,
  appeal: Appeal,
  decision: ReviewDecision,
  config: AppealConfig,
): ReviewerViolation[] {
  const violations: ReviewerViolation[] = [];
  const add = (rule: ReviewerViolation['rule'], explanation: string): void => {
    violations.push({ rule, explanation });
  };
  if (reviewer.reviewerId === appeal.submittedBy || reviewer.reviewerId === decision.subjectId) {
    add('submitter', 'The submitter or decision subject cannot review the appeal.');
  }
  if (config.prohibitOriginalReviewer && reviewer.reviewerId === decision.reviewerId) {
    add('original_reviewer', 'Reviewer made the original decision.');
  }
  if (
    reviewer.conflicts.subjectIds.includes(decision.subjectId) ||
    reviewer.conflicts.decisionIds.includes(decision.decisionId)
  ) {
    add('conflict_of_interest', 'Reviewer has a declared conflict of interest.');
  }
  if (!reviewer.roles.includes(config.reviewerRole)) {
    add('role', `Reviewer lacks the role "${config.reviewerRole}".`);
  }
  const missing = (config.qualificationsByCategory[decision.category] ?? []).filter(
    (q) => !reviewer.qualifications.includes(q),
  );
  if (missing.length > 0) {
    add('qualification', `Reviewer lacks qualifications: ${missing.join(', ')}.`);
  }
  return violations;
}

/** Returns the override record to store, or `undefined` when no rule was bypassed. */
export function authorizeAssignment(
  violations: ReviewerViolation[],
  assignedBy: Actor,
  config: AppealConfig,
  overrideReason?: string,
): { reason: string; bypassedRules: ReviewerRule[] } | undefined {
  if (violations.length === 0) return undefined;
  const details = violations.map((v) => v.explanation).join(' ');
  const bypassedRules: ReviewerRule[] = [];
  for (const { rule } of violations) {
    if (rule === 'submitter' || !config.overridableRules.includes(rule)) {
      throw new AppealError('reviewer_ineligible', details);
    }
    bypassedRules.push(rule);
  }
  if (!overrideReason?.trim()) {
    throw new AppealError('reviewer_ineligible', `${details} An override reason is required.`);
  }
  if (!assignedBy.roles.some((r) => config.overrideRoles.includes(r))) {
    throw new AppealError('unauthorized', `${assignedBy.actorId} may not override reviewer rules.`);
  }
  return { reason: overrideReason, bypassedRules };
}
