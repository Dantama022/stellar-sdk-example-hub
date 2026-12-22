import {
  AppealWorkflow,
  ReconsiderationInput,
  buildAppealReport,
  formatAppealReport,
  runAppealDemo,
} from '../examples/compliance/appeals';
import {
  config,
  independent,
  lead,
  makeDecision,
  newEvidence,
  reviewers,
  submitter,
} from '../examples/compliance/appeals/fixtures';

let now: string;
beforeEach(() => {
  now = '2026-12-05T00:00:00.000Z';
});

function accepted(overrides: Partial<typeof config> = {}) {
  const workflow = new AppealWorkflow(
    { ...config, ...overrides },
    [makeDecision('d1')],
    reviewers,
    () => now,
  );
  const { appealId } = workflow.submit({
    decisionId: 'd1',
    grounds: ['new_information'],
    explanation: 'New record.',
    evidence: [newEvidence],
    submittedBy: submitter,
  });
  workflow.checkEligibility(appealId);
  return { workflow, appealId };
}

function assigned() {
  const ctx = accepted();
  ctx.workflow.assignReviewer(ctx.appealId, independent.actorId, lead);
  return ctx;
}

const input = (overrides: Partial<ReconsiderationInput>): ReconsiderationInput => ({
  outcome: 'upheld',
  reason: 'Considered.',
  evidence: [newEvidence],
  ...overrides,
});

describe('reviewer independence', () => {
  it.each(['reviewer-original', 'reviewer-conflicted'])('rejects %s', (reviewerId) => {
    const { workflow, appealId } = accepted();
    expect(() => workflow.assignReviewer(appealId, reviewerId, lead)).toThrow();
  });

  it('allows only configured overrides, with a reason, from an authorized role', () => {
    const { workflow, appealId } = accepted();
    expect(() =>
      workflow.assignReviewer(appealId, 'reviewer-conflicted', lead, { overrideReason: 'x' }),
    ).toThrow('conflict');
    const appeal = workflow.assignReviewer(appealId, 'reviewer-original', lead, {
      overrideReason: 'No other qualified reviewer.',
    });
    expect(appeal.assignments[0].override?.bypassedRules).toEqual(['original_reviewer']);
  });

  it('keeps reassignment history and requires a reason', () => {
    const { workflow, appealId } = assigned();
    expect(() => workflow.assignReviewer(appealId, 'reviewer-second', lead)).toThrow('reason');
    const appeal = workflow.assignReviewer(appealId, 'reviewer-second', lead, {
      reason: 'Unavailable.',
    });
    expect(appeal.assignments.map((a) => a.endReason)).toEqual(['Unavailable.', undefined]);
    expect(() => workflow.reconsider(appealId, independent, input({}))).toThrow('assigned');
  });

  it('requires an assigner role', () => {
    const { workflow, appealId } = accepted();
    expect(() => workflow.assignReviewer(appealId, 'reviewer-second', submitter)).toThrow();
  });
});

describe('reconsideration outcomes', () => {
  it('upholds without changing the effective decision', () => {
    const { workflow, appealId } = assigned();
    const appeal = workflow.reconsider(appealId, independent, input({}));
    expect(appeal.impact?.changesEffectiveDecision).toBe(false);
    expect(appeal.downstreamTasks).toEqual([]);
  });

  it('overturns, triggers revalidation and preserves the original decision', () => {
    const { workflow, appealId } = assigned();
    const before = workflow.getDecision('d1');
    const appeal = workflow.reconsider(
      appealId,
      independent,
      input({ outcome: 'overturned', revisedOutcome: 'approved' }),
    );
    expect(appeal.impact?.effectiveOutcome).toBe('approved');
    expect(appeal.impact?.technicalVerification).toBe('not_established_by_appeal');
    expect(appeal.downstreamTasks).toHaveLength(3);
    expect(workflow.getDecision('d1')).toEqual(before);
  });

  it('modifies selected verifications only', () => {
    const { workflow, appealId } = assigned();
    const appeal = workflow.reconsider(
      appealId,
      independent,
      input({
        outcome: 'modified',
        revisedConditions: ['Recheck.'],
        affectedVerificationIds: ['ver-amount'],
      }),
    );
    expect(appeal.impact?.verificationIdsToRevalidate).toEqual(['ver-amount']);
  });

  it('returns a case for renewed verification', () => {
    const { workflow, appealId } = assigned();
    const appeal = workflow.reconsider(
      appealId,
      independent,
      input({ outcome: 'returned_for_verification' }),
    );
    expect(appeal.downstreamTasks.map((t) => t.type)).toEqual([
      'renewed_verification',
      'renewed_verification',
    ]);
  });

  it('requests evidence and resumes review', () => {
    const { workflow, appealId } = assigned();
    workflow.reconsider(
      appealId,
      independent,
      input({ outcome: 'additional_evidence_requested', evidence: [] }),
    );
    expect(() => workflow.addEvidence(appealId, lead, [newEvidence])).toThrow();
    expect(workflow.addEvidence(appealId, submitter, [newEvidence]).status).toBe('under_review');
  });

  it.each([
    ['overturn without change', { outcome: 'overturned' as const }],
    ['modify without change', { outcome: 'modified' as const }],
    ['missing reason', { reason: '' }],
    ['unknown evidence', { evidence: [{ ...newEvidence, evidenceId: 'nope' }] }],
  ])('rejects %s and leaves the appeal untouched', (_name, overrides) => {
    const { workflow, appealId } = assigned();
    const before = workflow.getAppeal(appealId);
    expect(() => workflow.reconsider(appealId, independent, input(overrides))).toThrow();
    expect(workflow.getAppeal(appealId)).toEqual(before);
  });
});

describe('lifecycle controls', () => {
  it('rejects invalid transitions', () => {
    const { workflow, appealId } = accepted();
    expect(() => workflow.close(appealId, lead, 'x')).toThrow('cannot move');
    expect(() => workflow.checkEligibility(appealId)).toThrow('cannot move');
  });

  it('supports withdrawal and keeps closed appeals immutable', () => {
    const { workflow, appealId } = assigned();
    expect(() => workflow.withdraw(appealId, lead, 'x')).toThrow('submitter');
    workflow.withdraw(appealId, submitter, 'Done.');
    const closed = workflow.close(appealId, lead, 'Closed.');
    closed.status = 'under_review';
    closed.history.length = 0;
    expect(workflow.getAppeal(appealId).status).toBe('closed');
    expect(() => workflow.withdraw(appealId, submitter, 'again')).toThrow();
    expect(() => workflow.reconsider(appealId, independent, input({}))).toThrow();
    expect(() => workflow.assignReviewer(appealId, 'reviewer-second', lead)).toThrow();
  });

  it('detects overdue reviews', () => {
    const { workflow } = assigned();
    expect(workflow.findOverdue()).toEqual([]);
    now = '2026-12-16T00:00:00.000Z';
    expect(workflow.findOverdue()).toHaveLength(1);
  });
});

describe('reports', () => {
  it('are deterministic and readable', () => {
    expect(runAppealDemo()).toEqual(runAppealDemo());
    const { workflow, appealId } = assigned();
    const text = formatAppealReport(buildAppealReport(workflow, appealId, now));
    expect(text).toContain('[under_review]');
    expect(text).toContain('Reviewer to reconsider the decision.');
  });

  it('cover every demo scenario', () => {
    const reports = runAppealDemo();
    expect(Object.values(reports).map((r) => r.appeal.status)).toEqual([
      'accepted',
      'rejected_as_ineligible',
      'under_review',
      'closed',
      'modified',
      'withdrawn',
      'under_review',
    ]);
    expect(reports.overdue.overdue).toBe(true);
  });
});
