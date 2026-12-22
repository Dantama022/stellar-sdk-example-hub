import {
  AdjudicationManager,
  ReviewConsistencyError,
  ReviewDecision,
  ReviewOutcome,
  analyzeReviewerConsistency,
  detectDisagreements,
  generateConsistencyReport,
  groupComparableDecisions,
  runDemo,
} from '../examples/compliance-review-consistency';

const NOW = '2026-12-01T09:00:00.000Z';
const RATIONALE = 'Retention clause 4.2 applies to this synthetic record.';

function d(
  reviewId: string,
  evidenceId: string,
  reviewerId: string,
  outcome: ReviewOutcome,
  o: Partial<ReviewDecision> = {},
): ReviewDecision {
  return {
    reviewId,
    evidenceId,
    reviewerId,
    outcome,
    category: 'retention',
    decidedAt: '2026-11-20T10:00:00.000Z',
    policyId: 'pol',
    policyVersion: '1',
    rationale: RATIONALE,
    supportingEvidenceRefs: ['ref-1'],
    status: 'completed',
    ...o,
  };
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ReviewConsistencyError);
    return (e as ReviewConsistencyError).code;
  }
  return 'no error';
}

describe('decision validation', () => {
  it.each([
    [[d('', 'e', 'r', 'rejected_invalid')], 'invalid_input'],
    [
      [d('r1', 'e', 'r', 'rejected_invalid'), d('r1', 'e', 's', 'rejected_invalid')],
      'duplicate_review',
    ],
    [[d('r1', 'e', '', 'rejected_invalid')], 'missing_reviewer'],
    [[d('r1', '', 'r', 'rejected_invalid')], 'invalid_input'],
    [[d('r1', 'e', 'r', 'maybe' as ReviewOutcome)], 'unsupported_outcome'],
    [[d('r1', 'e', 'r', 'rejected_invalid', { decidedAt: 'x' })], 'invalid_input'],
    [[d('r1', 'e', 'r', 'rejected_invalid', { confidence: 1.5 })], 'invalid_input'],
  ])('rejects invalid input %#', (decisions, expected) => {
    expect(code(() => groupComparableDecisions(decisions))).toBe(expected);
  });
});

describe('comparable grouping', () => {
  it('groups by evidence and excludes withdrawn, draft and superseded decisions', () => {
    const g = groupComparableDecisions([
      d('r1', 'ev-1', 'ana', 'approved_for_retention'),
      d('r2', 'ev-1', 'ben', 'approved_for_retention'),
      d('r3', 'ev-1', 'cy', 'rejected_invalid', { status: 'withdrawn' }),
      d('r4', 'ev-2', 'ana', 'recommended_for_archival', { status: 'draft' }),
      d('r5', 'ev-1', 'ana', 'recommended_for_archival', { decidedAt: '2026-11-21T10:00:00.000Z' }),
    ]);
    expect(g.groups.map((x) => [x.groupKey, x.decisions.map((y) => y.reviewId)])).toEqual([
      ['evidence:ev-1', ['r2', 'r5']],
    ]);
    expect(g.excluded).toEqual([
      { reviewId: 'r1', reason: 'superseded by r5' },
      { reviewId: 'r3', reason: 'status is withdrawn' },
      { reviewId: 'r4', reason: 'status is draft' },
    ]);
  });

  it('groups similar evidence by category', () => {
    const g = groupComparableDecisions(
      [
        d('r1', 'ev-1', 'ana', 'approved_for_retention'),
        d('r2', 'ev-2', 'ben', 'approved_for_retention'),
        d('r3', 'ev-3', 'ben', 'approved_for_retention', { category: 'sanctions' }),
      ],
      { groupBy: 'category' },
    );
    expect(g.groups.map((x) => [x.groupKey, x.evidenceIds])).toEqual([
      ['category:retention', ['ev-1', 'ev-2']],
      ['category:sanctions', ['ev-3']],
    ]);
  });

  it('marks mixed policy versions or splits them when samePolicyVersionOnly is set', () => {
    const ds = [
      d('r1', 'ev-1', 'ana', 'approved_for_retention'),
      d('r2', 'ev-1', 'ben', 'approved_for_retention', { policyVersion: '2' }),
    ];
    const mixed = groupComparableDecisions(ds);
    expect(mixed.groups[0]).toMatchObject({
      mixedPolicyVersions: true,
      policyVersions: ['pol:1', 'pol:2'],
    });
    const split = groupComparableDecisions(ds, { samePolicyVersionOnly: true });
    expect(split.groups.map((x) => x.groupKey)).toEqual([
      'evidence:ev-1@pol:1',
      'evidence:ev-1@pol:2',
    ]);
  });
});

describe('disagreement detection', () => {
  it('detects and explains outcome, retention, completeness, policy and rationale problems', () => {
    const g = groupComparableDecisions([
      d('r1', 'ev-1', 'ana', 'approved_for_retention', { evidenceComplete: true }),
      d('r2', 'ev-1', 'ben', 'recommended_for_archival', {
        evidenceComplete: false,
        policyVersion: '2',
        rationale: 'short',
        supportingEvidenceRefs: [],
      }),
    ]);
    const out = detectDisagreements(g);
    expect(out.map((x) => x.type)).toEqual([
      'completeness_conflict',
      'insufficient_rationale',
      'outcome_conflict',
      'policy_version_mismatch',
      'retention_conflict',
    ]);
    const byType = Object.fromEntries(out.map((x) => [x.type, x]));
    expect(byType.outcome_conflict.explanation).toBe(
      'Different outcomes: ana=approved_for_retention, ben=recommended_for_archival',
    );
    expect(byType.retention_conflict.reviewIds).toEqual(['r1', 'r2']);
    expect(byType.completeness_conflict.explanation).toMatch(/ana=complete, ben=incomplete/);
    expect(byType.policy_version_mismatch.policyVersions).toEqual(['pol:1', 'pol:2']);
    expect(byType.insufficient_rationale.reviewIds).toEqual(['r2']);
  });

  it('flags insufficient rationale even without a second reviewer', () => {
    const out = detectDisagreements(
      groupComparableDecisions([
        d('r1', 'ev-1', 'ana', 'approved_for_retention', { rationale: '' }),
      ]),
    );
    expect(out.map((x) => x.type)).toEqual(['insufficient_rationale']);
  });

  it('reports no disagreement when reviewers agree', () => {
    expect(
      detectDisagreements(
        groupComparableDecisions([
          d('r1', 'ev-1', 'ana', 'rejected_invalid'),
          d('r2', 'ev-1', 'ben', 'rejected_invalid'),
        ]),
      ),
    ).toEqual([]);
  });

  it('detects repeated disagreement in the same category', () => {
    const ds = [0, 1].flatMap((i) => [
      d(`a${i}`, `ev-${i}`, 'ana', 'approved_for_retention'),
      d(`b${i}`, `ev-${i}`, 'ben', 'escalated_for_specialist'),
    ]);
    const rec = detectDisagreements(groupComparableDecisions(ds)).find(
      (x) => x.type === 'recurring_category_disagreement',
    );
    expect(rec).toMatchObject({
      category: 'retention',
      reviewIds: ['a0', 'a1', 'b0', 'b1'],
      explanation: expect.stringMatching(/2 groups/),
    });
    expect(
      detectDisagreements(groupComparableDecisions(ds, { recurringThreshold: 3 })).some(
        (x) => x.type === 'recurring_category_disagreement',
      ),
    ).toBe(false);
  });
});

describe('reviewer consistency analysis', () => {
  it('distinguishes one reviewer diverging from broad (policy) disagreement', () => {
    const concentrated = [0, 1, 2].flatMap((i) => [
      d(`a${i}`, `ev-${i}`, 'ana', 'approved_for_retention'),
      d(`b${i}`, `ev-${i}`, 'ben', 'approved_for_retention'),
      d(`c${i}`, `ev-${i}`, 'cy', 'recommended_for_archival'),
    ]);
    const [one] = analyzeReviewerConsistency(groupComparableDecisions(concentrated));
    expect(one).toMatchObject({
      pattern: 'concentrated_on_one_reviewer',
      concentratedReviewerId: 'cy',
      disagreementRate: 1,
      highDisagreement: true,
    });

    const [broad] = analyzeReviewerConsistency(
      groupComparableDecisions([
        d('a0', 'ev-0', 'ana', 'approved_for_retention'),
        d('b0', 'ev-0', 'ben', 'recommended_for_archival'),
        d('c1', 'ev-1', 'cy', 'approved_for_retention'),
        d('e1', 'ev-1', 'eli', 'escalated_for_specialist'),
      ]),
    );
    expect(broad.pattern).toBe('possible_policy_ambiguity');

    // Two reviewers per group: disagreement cannot be attributed to either one.
    const [mixed] = analyzeReviewerConsistency(
      groupComparableDecisions(concentrated.filter((x) => !x.reviewId.startsWith('b'))),
    );
    expect(mixed.pattern).toBe('mixed');
    expect(mixed.concentratedReviewerId).toBeUndefined();

    const [calm] = analyzeReviewerConsistency(
      groupComparableDecisions([
        d('a', 'ev', 'ana', 'rejected_invalid'),
        d('b', 'ev', 'ben', 'rejected_invalid'),
      ]),
    );
    expect(calm).toMatchObject({ pattern: 'none', highDisagreement: false });
  });
});

describe('adjudication', () => {
  const decisions = [
    d('r1', 'ev-1', 'ana', 'approved_for_retention'),
    d('r2', 'ev-1', 'ben', 'recommended_for_archival'),
  ];
  const disagreement = () =>
    detectDisagreements(groupComparableDecisions(decisions)).find(
      (x) => x.type === 'outcome_conflict',
    )!;

  it('adjudicates independently without modifying original decisions', () => {
    const before = JSON.parse(JSON.stringify(decisions));
    const m = new AdjudicationManager(decisions, () => NOW);
    const c = m.flag(disagreement(), 'qa-lead');
    expect(code(() => m.assign(c.caseId, 'ana', 'qa-lead'))).toBe('not_independent');
    m.assign(c.caseId, 'dee', 'qa-lead');
    expect(
      code(() =>
        m.decide(c.caseId, {
          adjudicatorId: 'eli',
          outcome: 'approved_for_retention',
          rationale: 'x',
          overrideReason: 'y',
        }),
      ),
    ).toBe('invalid_transition');
    expect(
      code(() =>
        m.decide(c.caseId, {
          adjudicatorId: 'dee',
          outcome: 'nope' as ReviewOutcome,
          rationale: 'x',
          overrideReason: 'y',
        }),
      ),
    ).toBe('unsupported_outcome');
    expect(
      code(() =>
        m.decide(c.caseId, {
          adjudicatorId: 'dee',
          outcome: 'approved_for_retention',
          rationale: ' ',
          overrideReason: 'y',
        }),
      ),
    ).toBe('invalid_input');
    expect(code(() => m.close(c.caseId, 'qa-lead'))).toBe('invalid_transition');
    const resolved = m.decide(c.caseId, {
      adjudicatorId: 'dee',
      outcome: 'approved_for_retention',
      rationale: 'Clause 4.2 applies',
      overrideReason: 'Hold extension missed',
    });
    expect(resolved.decision).toMatchObject({
      confirmedReviewIds: ['r1'],
      overriddenReviewIds: ['r2'],
      decidedAt: NOW,
    });
    expect(resolved.status).toBe('resolved');
    expect(
      code(() =>
        m.decide(c.caseId, {
          adjudicatorId: 'dee',
          outcome: 'rejected_invalid',
          rationale: 'x',
          overrideReason: 'y',
        }),
      ),
    ).toBe('duplicate_adjudication');
    expect(code(() => m.assign(c.caseId, 'eli', 'qa-lead'))).toBe('invalid_transition');
    expect(m.close(c.caseId, 'qa-lead').events.map((e) => e.action)).toEqual([
      'flagged',
      'assigned',
      'decided',
      'closed',
    ]);
    expect(code(() => m.close(c.caseId, 'qa-lead'))).toBe('invalid_transition');

    expect(decisions).toEqual(before);
    expect(m.getOriginal('r2').outcome).toBe('recommended_for_archival');
    expect(Object.isFrozen(m.getOriginal('r2'))).toBe(true);
    expect(() => {
      (m.getOriginal('r2') as { outcome: string }).outcome = 'approved_for_retention';
    }).toThrow(TypeError);
  });

  it('rejects duplicate flags, unknown cases and unknown reviews', () => {
    const m = new AdjudicationManager(decisions, () => NOW);
    const c = m.flag(disagreement(), 'qa-lead');
    expect(code(() => m.flag(disagreement(), 'qa-lead'))).toBe('duplicate_adjudication');
    expect(code(() => m.assign('adj-99', 'dee', 'qa-lead'))).toBe('not_found');
    expect(
      code(() =>
        m.flag({ ...disagreement(), disagreementId: 'other', reviewIds: ['r-missing'] }, 'qa-lead'),
      ),
    ).toBe('not_found');
    expect(m.listCases()).toHaveLength(1);
    m.listCases()[0].status = 'closed';
    expect(m.listCases()[0].caseId).toBe(c.caseId);
    expect(m.listCases()[0].status).toBe('open');
  });
});

describe('consistency report', () => {
  it('exports scope, ids, metrics, disagreements, adjudications and unresolved cases', () => {
    const decisions = [
      d('r1', 'ev-1', 'ana', 'approved_for_retention'),
      d('r2', 'ev-1', 'ben', 'recommended_for_archival'),
      d('r3', 'ev-2', 'ana', 'rejected_invalid'),
      d('r4', 'ev-2', 'ben', 'rejected_invalid', { policyVersion: '2' }),
      d('r5', 'ev-3', 'cy', 'rejected_invalid', { status: 'withdrawn' }),
    ];
    const m = new AdjudicationManager(decisions, () => NOW);
    const outcome = detectDisagreements(groupComparableDecisions(decisions)).find(
      (x) => x.type === 'outcome_conflict',
    )!;
    m.flag(outcome, 'qa-lead');
    const r = generateConsistencyReport(decisions, {
      adjudication: m,
      kappaPairs: [['ana', 'ben']],
      now: NOW,
    });
    expect(r.notice).toMatch(/not proof of correctness/);
    expect(r.scope.excluded).toEqual([{ reviewId: 'r5', reason: 'status is withdrawn' }]);
    expect(r.evidenceIds).toEqual(['ev-1', 'ev-2']);
    expect(r.reviewIds).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(r.reviewerIds).toEqual(['ana', 'ben']);
    expect(r.policyVersions).toEqual(['pol:1', 'pol:2']);
    expect(r.metrics.status).toBe('insufficient_sample');
    expect(r.kappa[0].status).toBe('insufficient_sample');
    expect(r.originalDecisions.map((x) => x.reviewId)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(r.unresolvedCaseIds).toEqual(['adj-1']);
    expect(r.unflaggedDisagreementIds).toEqual([
      'policy_version_mismatch:evidence:ev-2',
      'retention_conflict:evidence:ev-1',
    ]);
    expect(JSON.parse(JSON.stringify(r)).adjudications[0].events[0].action).toBe('flagged');
    expect(generateConsistencyReport(decisions, { now: NOW }).adjudications).toEqual([]);
  });

  it('runs the demo', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    runDemo();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
