import { AppealSubmission, AppealWorkflow } from '../examples/compliance/appeals';
import {
  config,
  lead,
  makeDecision,
  newEvidence,
  reviewers,
  submitter,
  independent,
  originalEvidence,
} from '../examples/compliance/appeals/fixtures';

const NOW = '2026-12-05T00:00:00.000Z';

function setup(overrides: Partial<typeof config> = {}, completedAt?: string) {
  return new AppealWorkflow(
    { ...config, ...overrides },
    [makeDecision('d1', completedAt ? { completedAt } : {})],
    reviewers,
    () => NOW,
  );
}

function submission(overrides: Partial<AppealSubmission> = {}): AppealSubmission {
  return {
    decisionId: 'd1',
    grounds: ['new_information'],
    explanation: 'New record.',
    evidence: [newEvidence],
    submittedBy: submitter,
    ...overrides,
  };
}

function failedRules(workflow: AppealWorkflow, input: AppealSubmission): string[] {
  const appeal = workflow.checkEligibility(workflow.submit(input).appealId);
  return appeal.eligibility!.checks.filter((c) => !c.passed).map((c) => c.rule);
}

describe('appeal submission', () => {
  it('accepts a valid appeal with a stable identifier and a review due date', () => {
    const first = setup().submit(submission());
    const second = setup().submit(submission());
    expect(first.appealId).toBe(second.appealId);
    const workflow = setup();
    const appeal = workflow.checkEligibility(workflow.submit(submission()).appealId);
    expect(appeal.status).toBe('accepted');
    expect(appeal.reviewDueAt).toBe('2026-12-15T00:00:00.000Z');
  });

  it.each([
    ['unknown decision', { decisionId: 'missing' }],
    ['no grounds', { grounds: [] }],
    ['blank explanation', { explanation: ' ' }],
    ['correction without target', { evidence: [{ ...newEvidence, kind: 'corrected' as const }] }],
  ])('rejects %s', (_name, overrides) => {
    expect(() => setup().submit(submission(overrides))).toThrow();
  });

  it('rejects appeals against incomplete reviews', () => {
    const workflow = new AppealWorkflow(
      config,
      [makeDecision('d1', { completedAt: undefined })],
      reviewers,
    );
    expect(() => workflow.submit(submission())).toThrow('completed');
  });

  it('prevents duplicate active appeals unless permitted', () => {
    const workflow = setup();
    workflow.submit(submission());
    expect(() => workflow.submit(submission())).toThrow('already covers');
    expect(() =>
      workflow.submit(submission({ grounds: ['incorrect_interpretation'] })),
    ).not.toThrow();

    const permissive = setup({ allowDuplicateActiveAppeals: true });
    const a = permissive.submit(submission());
    const b = permissive.submit(submission());
    expect(a.appealId).not.toBe(b.appealId);
  });
});

describe('appeal eligibility', () => {
  it('explains each failed rule', () => {
    const workflow = setup({ appealableOutcomes: ['approved'] });
    expect(
      failedRules(
        workflow,
        submission({
          grounds: ['new_information', 'procedural_error'],
          evidence: [],
          submittedBy: { actorId: 'stranger', roles: [] },
        }),
      ),
    ).toEqual([
      'appealable_decision',
      'permitted_grounds',
      'required_evidence',
      'authorized_submitter',
    ]);
  });

  it('enforces the configured deadline and only authorized exceptions', () => {
    const old = '2026-10-01T00:00:00.000Z';
    expect(failedRules(setup({}, old), submission())).toEqual(['submission_deadline']);
    expect(failedRules(setup({ submissionWindowDays: 120 }, old), submission())).toEqual([]);
    expect(
      failedRules(setup({}, old), submission({ lateException: { reason: 'x', approvedBy: lead } })),
    ).toEqual([]);
    expect(
      failedRules(
        setup({}, old),
        submission({ lateException: { reason: 'x', approvedBy: independent } }),
      ),
    ).toEqual(['submission_deadline']);
  });

  it('blocks re-appeal of resolved grounds without new evidence', () => {
    const workflow = setup();
    const { appealId } = workflow.submit(submission());
    workflow.checkEligibility(appealId);
    workflow.assignReviewer(appealId, independent.actorId, lead);
    workflow.reconsider(appealId, independent, {
      outcome: 'upheld',
      reason: 'Unchanged.',
      evidence: [originalEvidence],
    });
    expect(failedRules(workflow, submission())).toEqual(['previously_resolved']);
    expect(
      failedRules(workflow, submission({ evidence: [{ ...newEvidence, evidenceId: 'ev-later' }] })),
    ).toEqual([]);
  });
});
