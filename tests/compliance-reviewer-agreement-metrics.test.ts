import {
  ReviewConsistencyError,
  ReviewDecision,
  ReviewOutcome,
  calculateAgreementMetrics,
  cohensKappa,
  groupComparableDecisions,
} from '../examples/compliance-review-consistency';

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
    rationale: 'Synthetic rationale long enough to pass.',
    supportingEvidenceRefs: ['ref'],
    status: 'completed',
    ...o,
  };
}

function pairs(
  a: ReviewOutcome[],
  b: ReviewOutcome[],
  o: Partial<ReviewDecision> = {},
): ReviewDecision[] {
  return [
    ...a.map((x, i) => d(`a${i}`, `ev-${i}`, 'ana', x, o)),
    ...b.map((x, i) => d(`b${i}`, `ev-${i}`, 'ben', x, o)),
  ];
}

const R: ReviewOutcome = 'approved_for_retention';
const A: ReviewOutcome = 'recommended_for_archival';
const I: ReviewOutcome = 'additional_information_required';

describe('agreement metrics', () => {
  it('calculates exact agreement, reviewer rates, distribution and breakdowns', () => {
    const ds = [
      ...pairs([R, R, A, R], [R, A, A, R]),
      d('c0', 'ev-0', 'cy', R),
      d('x9', 'ev-9', 'ana', I, { category: 'sanctions', policyVersion: '2' }),
      d('y9', 'ev-9', 'ben', I, { category: 'sanctions', policyVersion: '2' }),
    ];
    const m = calculateAgreementMetrics(groupComparableDecisions(ds));
    expect(m.status).toBe('ok');
    expect(m.totalComparableGroups).toBe(5);
    expect(m.totalComparableReviews).toBe(11);
    expect(m.exactAgreementPct).toBe(80);
    expect(m.disagreementFrequencyPct).toBe(20);
    expect(m.reviewerAgreement).toEqual({
      ana: { comparisons: 6, agreementPct: 83.33 },
      ben: { comparisons: 6, agreementPct: 83.33 },
      cy: { comparisons: 2, agreementPct: 100 },
    });
    expect(m.outcomeDistribution).toMatchObject({
      approved_for_retention: 6,
      recommended_for_archival: 3,
      additional_information_required: 2,
      rejected_invalid: 0,
    });
    expect(m.byCategory).toEqual({
      retention: { comparableGroups: 4, agreementPct: 75 },
      sanctions: { comparableGroups: 1, agreementPct: undefined },
    });
    expect(m.byPolicyVersion['pol:1']).toEqual({ comparableGroups: 4, agreementPct: 75 });
  });

  it('withholds percentages for insufficient samples', () => {
    const m = calculateAgreementMetrics(groupComparableDecisions(pairs([R, R], [R, A])));
    expect(m.status).toBe('insufficient_sample');
    expect(m.notes[0]).toMatch(/2 comparable group\(s\), 3 required/);
    expect(m.exactAgreementPct).toBeUndefined();
    expect(m.reviewerAgreement.ana).toEqual({ comparisons: 2, agreementPct: undefined });
  });

  it('ignores groups with a single reviewer and notes mixed policy versions', () => {
    const ds = [
      ...pairs([R, R, R], [R, R, R]),
      d('solo', 'ev-x', 'cy', A),
      d('mix', 'ev-0', 'cy', R, { policyVersion: '9' }),
    ];
    const m = calculateAgreementMetrics(groupComparableDecisions(ds));
    expect(m.totalComparableGroups).toBe(3);
    expect(m.notes.some((n) => /mix policy versions/.test(n))).toBe(true);
    expect(Object.keys(m.byPolicyVersion).sort()).toEqual(['mixed', 'pol:1']);
  });
});

describe("Cohen's kappa", () => {
  it('matches the hand-computed value on a valid dataset', () => {
    const k = cohensKappa(pairs([R, R, A, R, I, R], [R, A, A, R, I, R]), 'ana', 'ben', 5);
    // po = 5/6, pe = (4*3 + 1*2 + 1*1) / 36 = 15/36, kappa = (po - pe) / (1 - pe) = 0.7143
    expect(k).toMatchObject({
      status: 'ok',
      pairs: 6,
      observedAgreement: 0.8333,
      expectedAgreement: 0.4167,
      kappa: 0.7143,
    });
  });

  it('returns kappa 1 for perfect agreement across several outcomes and negative for systematic disagreement', () => {
    expect(cohensKappa(pairs([R, A, I, R, A], [R, A, I, R, A]), 'ana', 'ben', 5).kappa).toBe(1);
    expect(cohensKappa(pairs([R, A, R, A, R, A], [A, R, A, R, A, R]), 'ana', 'ben', 5).kappa).toBe(
      -1,
    );
  });

  it('refuses insufficient samples', () => {
    const k = cohensKappa(pairs([R, A], [R, A]), 'ana', 'ben', 5);
    expect(k).toMatchObject({ status: 'insufficient_sample', pairs: 2 });
    expect(k.kappa).toBeUndefined();
  });

  it('marks the degenerate single-outcome case instead of returning NaN', () => {
    const k = cohensKappa(pairs([R, R, R, R, R], [R, R, R, R, R]), 'ana', 'ben', 5);
    expect(k.status).toBe('degenerate');
    expect(k.kappa).toBeUndefined();
    expect(k.expectedAgreement).toBe(1);
  });

  it('excludes pairs decided under incompatible policy versions', () => {
    const ds = [
      ...pairs([R, A, R], [R, A, R]).map((x) =>
        x.reviewerId === 'ben' ? { ...x, policyVersion: '2' } : x,
      ),
    ];
    expect(cohensKappa(ds, 'ana', 'ben', 1)).toMatchObject({
      status: 'incompatible',
      pairs: 0,
      excludedPairs: 3,
    });
    const partial = [
      ...pairs([R, A, R, A, R, A], [R, A, R, A, R, A]),
      d('a9', 'ev-9', 'ana', R),
      d('b9', 'ev-9', 'ben', A, { policyVersion: '2' }),
    ];
    expect(cohensKappa(partial, 'ana', 'ben', 5)).toMatchObject({
      status: 'ok',
      pairs: 6,
      excludedPairs: 1,
      kappa: 1,
    });
  });

  it('uses only completed, latest decisions and only items both reviewers rated', () => {
    const ds = [
      ...pairs([R, A, R, A, R], [R, A, R, A, R]),
      d('a0-old', 'ev-0', 'ana', I, { decidedAt: '2026-11-01T00:00:00.000Z' }),
      d('b-w', 'ev-1', 'ben', I, { status: 'withdrawn' }),
      d('a-only', 'ev-7', 'ana', I),
    ];
    expect(cohensKappa(ds, 'ana', 'ben', 5)).toMatchObject({ status: 'ok', pairs: 5, kappa: 1 });
  });

  it('rejects invalid statistical input', () => {
    const ds = pairs([R], [R]);
    const err = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as ReviewConsistencyError).code;
      }
      return 'no error';
    };
    expect(err(() => cohensKappa(ds, 'ana', 'ana', 5))).toBe('invalid_statistical_input');
    expect(err(() => cohensKappa(ds, '', 'ben', 5))).toBe('invalid_statistical_input');
    expect(err(() => cohensKappa(ds, 'ana', 'ben', 0))).toBe('invalid_statistical_input');
    expect(
      err(() => cohensKappa([d('z', 'e', 'ana', 'bogus' as ReviewOutcome)], 'ana', 'ben', 1)),
    ).toBe('unsupported_outcome');
  });
});
