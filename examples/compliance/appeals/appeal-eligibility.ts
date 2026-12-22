import { ACTIVE_STATUSES } from './lifecycle';
import {
  Appeal,
  AppealConfig,
  AppealSubmission,
  EligibilityCheck,
  EligibilityResult,
  ReviewDecision,
} from './types';

const DAY_MS = 86_400_000;

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * DAY_MS).toISOString();
}

function sharesGround(a: Appeal, grounds: AppealSubmission['grounds']): boolean {
  return a.grounds.some((ground) => grounds.includes(ground));
}

/** Active appeals against the same decision that share at least one ground. */
export function findDuplicateActive(
  submission: Pick<AppealSubmission, 'decisionId' | 'grounds'>,
  existing: readonly Appeal[],
): Appeal[] {
  return existing.filter(
    (a) =>
      a.decisionId === submission.decisionId &&
      ACTIVE_STATUSES.includes(a.status) &&
      sharesGround(a, submission.grounds),
  );
}

export interface EligibilityInput {
  appeal: Appeal;
  submitter: AppealSubmission['submittedBy'];
  decision: ReviewDecision;
  others: readonly Appeal[];
  config: AppealConfig;
  now: string;
}

/** Evaluates every rule, so an ineligible submitter sees all the reasons at once. */
export function evaluateEligibility(input: EligibilityInput): EligibilityResult {
  const { appeal, submitter, decision, others, config, now } = input;
  const checks: EligibilityCheck[] = [];
  const check = (rule: string, passed: boolean, ok: string, fail: string): void => {
    checks.push({ rule, passed, explanation: passed ? ok : fail });
  };

  check(
    'appealable_decision',
    config.appealableOutcomes.includes(decision.outcome),
    `Outcome "${decision.outcome}" is appealable.`,
    `Outcome "${decision.outcome}" is not configured as appealable.`,
  );

  const forbidden = appeal.grounds.filter((g) => !config.permittedGrounds.includes(g));
  check(
    'permitted_grounds',
    forbidden.length === 0,
    'All grounds are permitted.',
    `Grounds not permitted: ${forbidden.join(', ')}.`,
  );

  const needsEvidence = appeal.grounds.filter((g) => config.groundsRequiringEvidence.includes(g));
  check(
    'required_evidence',
    needsEvidence.length === 0 || appeal.evidence.length > 0,
    'Required evidence is present or none is required.',
    `Evidence is required for: ${needsEvidence.join(', ')}.`,
  );

  check(
    'authorized_submitter',
    submitter.actorId === decision.subjectId ||
      submitter.roles.some((r) => config.submitterRoles.includes(r)),
    'Submitter is the decision subject or holds a submitter role.',
    'Submitter is neither the decision subject nor holds a submitter role.',
  );

  const resolved = others.filter(
    (a) => a.decisionId === appeal.decisionId && a.finalOutcome && sharesGround(a, appeal.grounds),
  );
  const seen = new Set(
    resolved.flatMap((a) => a.evidence.map((e) => `${e.evidenceId}@${e.revisionId}`)),
  );
  const hasNewEvidence = appeal.evidence.some((e) => !seen.has(`${e.evidenceId}@${e.revisionId}`));
  check(
    'previously_resolved',
    resolved.length === 0 || (config.allowReappealWithNewEvidence && hasNewEvidence),
    resolved.length === 0
      ? 'No resolved appeal covers these grounds.'
      : 'Re-appeal allowed because new evidence was supplied.',
    `Already resolved by ${resolved.map((a) => a.appealId).join(', ')}.`,
  );

  const deadline = addDays(decision.completedAt as string, config.submissionWindowDays);
  const onTime = Date.parse(appeal.submittedAt) <= Date.parse(deadline);
  const exception = appeal.lateException;
  const exceptionValid =
    !onTime &&
    !!exception &&
    exception.reason.trim() !== '' &&
    exception.approvedBy.actorId !== appeal.submittedBy &&
    exception.approvedBy.roles.some((r) => config.lateExceptionRoles.includes(r));
  check(
    'submission_deadline',
    onTime || exceptionValid,
    onTime
      ? `Submitted before the deadline ${deadline}.`
      : `Late submission excepted by ${exception?.approvedBy.actorId}: ${exception?.reason}`,
    `Submitted after the deadline ${deadline} without an authorized exception.`,
  );

  return {
    eligible: checks.every((c) => c.passed),
    lateExceptionApplied: exceptionValid,
    checkedAt: now,
    checks,
  };
}
