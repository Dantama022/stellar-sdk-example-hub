import { createHash } from 'crypto';
import { addDays, evaluateEligibility, findDuplicateActive } from './appeal-eligibility';
import { analyzeImpact, buildDownstreamTasks } from './appeal-impact-analyzer';
import { AppealError } from './errors';
import { assertTransition } from './lifecycle';
import { authorizeAssignment, findReviewerViolations } from './reviewer-assignment';
import {
  Actor,
  Appeal,
  AppealConfig,
  AppealReviewer,
  AppealStatus,
  AppealSubmission,
  Clock,
  EvidenceRef,
  ReconsiderationDecision,
  ReconsiderationInput,
  ReviewDecision,
} from './types';

function assertEvidence(evidence: readonly EvidenceRef[]): void {
  for (const ref of evidence) {
    if (!ref.evidenceId.trim() || !ref.revisionId.trim()) {
      throw new AppealError('invalid_submission', 'Evidence needs an id and a revision id.');
    }
    if (ref.kind === 'corrected' && !ref.supersedesRevisionId) {
      throw new AppealError('invalid_submission', 'Corrected evidence must name what it corrects.');
    }
  }
}

/**
 * In-memory appeal workflow. Inputs are copied in and records are copied out, so
 * callers cannot rewrite history (including closed appeals) by mutating objects.
 */
export class AppealWorkflow {
  private readonly decisions = new Map<string, ReviewDecision>();
  private readonly reviewers = new Map<string, AppealReviewer>();
  private readonly appeals = new Map<string, Appeal>();
  private readonly submitters = new Map<string, Actor>();

  constructor(
    private readonly config: AppealConfig,
    decisions: readonly ReviewDecision[],
    reviewers: readonly AppealReviewer[],
    private readonly clock: Clock = () => new Date().toISOString(),
  ) {
    for (const decision of decisions) {
      if (this.decisions.has(decision.decisionId)) {
        throw new AppealError('invalid_submission', `Duplicate decision ${decision.decisionId}.`);
      }
      this.decisions.set(decision.decisionId, structuredClone(decision));
    }
    for (const reviewer of reviewers) {
      this.reviewers.set(reviewer.reviewerId, structuredClone(reviewer));
    }
  }

  getDecision(decisionId: string): ReviewDecision {
    return structuredClone(this.decision(decisionId));
  }

  getAppeal(appealId: string): Appeal {
    return structuredClone(this.appeal(appealId));
  }

  listAppeals(): Appeal[] {
    return structuredClone([...this.appeals.values()]);
  }

  submit(submission: AppealSubmission): Appeal {
    const decision = this.decision(submission.decisionId);
    if (!decision.completedAt) {
      throw new AppealError('invalid_submission', 'Only completed reviews can be appealed.');
    }
    const grounds = [...new Set(submission.grounds)].sort();
    if (grounds.length === 0 || !submission.explanation.trim()) {
      throw new AppealError('invalid_submission', 'Grounds and an explanation are required.');
    }
    if (!submission.submittedBy.actorId.trim()) {
      throw new AppealError('invalid_submission', 'A submitting party is required.');
    }
    assertEvidence(submission.evidence);

    const duplicates = findDuplicateActive({ decisionId: submission.decisionId, grounds }, [
      ...this.appeals.values(),
    ]);
    if (duplicates.length > 0 && !this.config.allowDuplicateActiveAppeals) {
      throw new AppealError(
        'duplicate_appeal',
        `Active appeal ${duplicates[0].appealId} already covers these grounds.`,
      );
    }

    const submittedAt = this.clock();
    const appealId = this.nextId(
      [decision.decisionId, grounds.join(','), submission.submittedBy.actorId, submittedAt].join(
        '|',
      ),
    );
    const appeal: Appeal = {
      appealId,
      decisionId: decision.decisionId,
      grounds,
      explanation: submission.explanation,
      evidence: structuredClone(submission.evidence),
      submittedBy: submission.submittedBy.actorId,
      submittedAt,
      status: 'submitted',
      history: [
        {
          from: null,
          to: 'submitted',
          actorId: submission.submittedBy.actorId,
          at: submittedAt,
          reason: 'Appeal submitted.',
        },
      ],
      lateException: structuredClone(submission.lateException),
      assignments: [],
      reconsiderations: [],
      downstreamTasks: [],
    };
    this.appeals.set(appealId, appeal);
    this.submitters.set(appealId, structuredClone(submission.submittedBy));
    return this.getAppeal(appealId);
  }

  checkEligibility(appealId: string): Appeal {
    const appeal = this.appeal(appealId);
    const now = this.clock();
    this.move(appeal, 'eligibility_check', 'system', now, 'Eligibility evaluation started.');
    appeal.eligibility = evaluateEligibility({
      appeal,
      submitter: this.submitters.get(appealId) as Actor,
      decision: this.decision(appeal.decisionId),
      others: [...this.appeals.values()].filter((a) => a.appealId !== appealId),
      config: this.config,
      now,
    });
    if (appeal.eligibility.eligible) {
      appeal.reviewDueAt = addDays(now, this.config.reviewPeriodDays);
      this.move(appeal, 'accepted', 'system', now, 'All eligibility rules passed.');
    } else {
      const failed = appeal.eligibility.checks.filter((c) => !c.passed).map((c) => c.rule);
      this.move(appeal, 'rejected_as_ineligible', 'system', now, `Failed: ${failed.join(', ')}.`);
    }
    return this.getAppeal(appealId);
  }

  /** Assigns or reassigns. Reassignment requires `reason`. */
  assignReviewer(
    appealId: string,
    reviewerId: string,
    assignedBy: Actor,
    options: { overrideReason?: string; reason?: string } = {},
  ): Appeal {
    const appeal = this.appeal(appealId);
    this.requireRole(assignedBy, this.config.assignerRoles, 'assign reviewers');
    if (!['accepted', 'under_review', 'additional_evidence_requested'].includes(appeal.status)) {
      throw new AppealError('invalid_transition', `Cannot assign while ${appeal.status}.`);
    }
    const reviewer = this.reviewers.get(reviewerId);
    if (!reviewer) throw new AppealError('not_found', `Unknown reviewer ${reviewerId}.`);

    const current = appeal.assignments.find((a) => !a.endedAt);
    if (current?.reviewerId === reviewerId) {
      throw new AppealError('reviewer_ineligible', 'Reviewer is already assigned.');
    }
    if (current && !options.reason?.trim()) {
      throw new AppealError('reviewer_ineligible', 'Reassignment requires a reason.');
    }
    const override = authorizeAssignment(
      findReviewerViolations(reviewer, appeal, this.decision(appeal.decisionId), this.config),
      assignedBy,
      this.config,
      options.overrideReason,
    );
    const now = this.clock();
    if (current) {
      current.endedAt = now;
      current.endReason = options.reason;
    }
    appeal.assignments.push({
      reviewerId,
      assignedBy: assignedBy.actorId,
      assignedAt: now,
      override,
    });
    if (appeal.status === 'accepted') {
      this.move(appeal, 'under_review', assignedBy.actorId, now, `Assigned to ${reviewerId}.`);
    }
    return this.getAppeal(appealId);
  }

  addEvidence(appealId: string, actor: Actor, evidence: EvidenceRef[]): Appeal {
    const appeal = this.appeal(appealId);
    if (appeal.status !== 'additional_evidence_requested') {
      throw new AppealError('invalid_transition', 'No additional evidence has been requested.');
    }
    if (actor.actorId !== appeal.submittedBy) {
      throw new AppealError('unauthorized', 'Only the submitter may add evidence.');
    }
    if (evidence.length === 0) {
      throw new AppealError('invalid_submission', 'At least one evidence reference is required.');
    }
    assertEvidence(evidence);
    appeal.evidence.push(...structuredClone(evidence));
    this.move(appeal, 'under_review', actor.actorId, this.clock(), 'Additional evidence received.');
    return this.getAppeal(appealId);
  }

  reconsider(appealId: string, reviewer: Actor, input: ReconsiderationInput): Appeal {
    const appeal = this.appeal(appealId);
    const current = appeal.assignments.find((a) => !a.endedAt);
    if (current?.reviewerId !== reviewer.actorId) {
      throw new AppealError('unauthorized', 'Only the assigned reviewer may decide the appeal.');
    }
    assertTransition(appeal.status, input.outcome);
    if (!input.reason.trim()) {
      throw new AppealError('invalid_reconsideration', 'A decision reason is required.');
    }
    if (input.evidence.length === 0 && input.outcome !== 'additional_evidence_requested') {
      throw new AppealError('invalid_reconsideration', 'Cite the evidence considered.');
    }
    const decision = this.decision(appeal.decisionId);
    const available = new Set(
      [...decision.evidence, ...appeal.evidence].map((e) => `${e.evidenceId}@${e.revisionId}`),
    );
    const unknown = input.evidence.filter((e) => !available.has(`${e.evidenceId}@${e.revisionId}`));
    if (unknown.length > 0) {
      throw new AppealError(
        'invalid_reconsideration',
        `Evidence not on file: ${unknown.map((e) => e.evidenceId).join(', ')}.`,
      );
    }

    const now = this.clock();
    const result: ReconsiderationDecision = {
      ...structuredClone(input),
      appealId,
      originalDecisionId: appeal.decisionId,
      reviewerId: reviewer.actorId,
      decidedAt: now,
    };
    if (input.outcome !== 'additional_evidence_requested') {
      // Computed before any mutation so an invalid result leaves the appeal untouched.
      appeal.impact = analyzeImpact(decision, result);
      appeal.finalOutcome = input.outcome;
      appeal.downstreamTasks = buildDownstreamTasks(
        appealId,
        appeal.decisionId,
        input.outcome,
        appeal.impact,
        now,
      );
    }
    appeal.reconsiderations.push(result);
    this.move(appeal, input.outcome, reviewer.actorId, now, input.reason);
    return this.getAppeal(appealId);
  }

  withdraw(appealId: string, actor: Actor, reason: string): Appeal {
    const appeal = this.appeal(appealId);
    if (actor.actorId !== appeal.submittedBy) {
      throw new AppealError('unauthorized', 'Only the submitter may withdraw the appeal.');
    }
    this.move(appeal, 'withdrawn', actor.actorId, this.clock(), reason);
    return this.getAppeal(appealId);
  }

  close(appealId: string, actor: Actor, reason: string): Appeal {
    const appeal = this.appeal(appealId);
    this.requireRole(actor, this.config.closerRoles, 'close appeals');
    this.move(appeal, 'closed', actor.actorId, this.clock(), reason);
    return this.getAppeal(appealId);
  }

  /** Appeals still awaiting a result after their review due date. */
  findOverdue(asOf: string = this.clock()): Appeal[] {
    return this.listAppeals().filter(
      (a) =>
        ['accepted', 'under_review', 'additional_evidence_requested'].includes(a.status) &&
        !!a.reviewDueAt &&
        Date.parse(asOf) > Date.parse(a.reviewDueAt),
    );
  }

  private nextId(seed: string): string {
    for (let n = 0; ; n += 1) {
      const id = `apl-${createHash('sha256').update(`${seed}|${n}`).digest('hex').slice(0, 16)}`;
      if (!this.appeals.has(id)) return id;
    }
  }

  private move(
    appeal: Appeal,
    to: AppealStatus,
    actorId: string,
    at: string,
    reason: string,
  ): void {
    assertTransition(appeal.status, to);
    appeal.history.push({ from: appeal.status, to, actorId, at, reason });
    appeal.status = to;
  }

  private requireRole(actor: Actor, roles: string[], action: string): void {
    if (!actor.roles.some((r) => roles.includes(r))) {
      throw new AppealError('unauthorized', `${actor.actorId} may not ${action}.`);
    }
  }

  private decision(decisionId: string): ReviewDecision {
    const decision = this.decisions.get(decisionId);
    if (!decision) throw new AppealError('not_found', `Unknown review decision ${decisionId}.`);
    return decision;
  }

  private appeal(appealId: string): Appeal {
    const appeal = this.appeals.get(appealId);
    if (!appeal) throw new AppealError('not_found', `Unknown appeal ${appealId}.`);
    return appeal;
  }
}
