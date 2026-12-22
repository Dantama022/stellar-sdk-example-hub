import {
  DEFAULT_RISK_WEIGHTS,
  InMemoryReviewDataSource,
  QaSamplingEngine,
  QaSamplingError,
  ReviewRecord,
  RiskWeights,
  createSeededRng,
  riskWeight,
  riskWeightedSample,
  targetedSample,
} from '../examples/compliance-qa-sampling';

const NOW = '2026-12-01T09:00:00.000Z';

function rec(id: string, o: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    reviewId: id,
    evidenceId: `ev-${id}`,
    reviewerId: 'rev-a',
    category: 'retention',
    outcome: 'approved_for_retention',
    policyId: 'pol',
    policyVersion: '1',
    riskClassification: 'low',
    completedAt: '2026-11-10T00:00:00.000Z',
    status: 'completed',
    ...o,
  };
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(QaSamplingError);
    return (e as QaSamplingError).code;
  }
  return 'no error';
}

const ZERO: RiskWeights = {
  classification: { low: 0, medium: 0, high: 0, critical: 0 },
  indicators: {
    reviewerDisagreement: 0,
    policyConflict: 0,
    missingDocumentation: 0,
    previousQaFailure: 0,
    complexDecision: 0,
  },
};

describe('risk weights', () => {
  it('adds classification and indicator weights with explained factors', () => {
    const w = riskWeight(
      rec('a', {
        riskClassification: 'high',
        riskIndicators: { previousQaFailure: true, policyConflict: true, complexDecision: false },
      }),
      DEFAULT_RISK_WEIGHTS,
    );
    expect(w).toEqual({
      weight: 11,
      factors: ['high risk (+4)', 'policyConflict (+3)', 'previousQaFailure (+4)'],
    });
  });

  it('uses configured weights independently of sampling logic', () => {
    const custom: RiskWeights = {
      ...ZERO,
      indicators: { ...ZERO.indicators, missingDocumentation: 5 },
    };
    expect(
      riskWeight(rec('a', { riskIndicators: { missingDocumentation: true } }), custom).weight,
    ).toBe(5);
  });

  it('rejects missing classifications and invalid weights', () => {
    expect(
      code(() => riskWeight(rec('a', { riskClassification: undefined }), DEFAULT_RISK_WEIGHTS)),
    ).toBe('missing_risk_classification');
    expect(
      code(() =>
        riskWeight(rec('a'), { ...ZERO, classification: { ...ZERO.classification, low: -1 } }),
      ),
    ).toBe('incompatible_config');
  });
});

describe('risk-weighted selection', () => {
  const pop = [
    rec('crit', { riskClassification: 'critical', riskIndicators: { reviewerDisagreement: true } }),
    ...Array.from({ length: 9 }, (_, i) => rec(`low-${i}`)),
  ];

  it('favours high-risk records across many seeds', () => {
    let hits = 0;
    for (let seed = 0; seed < 200; seed++) {
      if (riskWeightedSample(pop, 1, createSeededRng(seed)).some((s) => s.reviewId === 'crit'))
        hits++;
    }
    // crit weight 11 vs nine records of weight 1: expected share 11/20 = 55%.
    expect(hits).toBeGreaterThan(80);
    expect(hits).toBeLessThan(140);
  });

  it('never selects zero-weight records and never duplicates', () => {
    const weights: RiskWeights = {
      ...ZERO,
      classification: { ...ZERO.classification, critical: 1 },
    };
    const s = riskWeightedSample(pop, 5, createSeededRng(3), weights);
    expect(s.map((x) => x.reviewId)).toEqual(['crit']);
    const all = riskWeightedSample(pop, 10, createSeededRng(3));
    expect(new Set(all.map((x) => x.reviewId)).size).toBe(10);
    expect(all[0].rationale).toMatch(/risk-weighted draw \(weight \d+ of \d+ remaining\)/);
  });

  it('fails when every record has zero weight', () => {
    expect(code(() => riskWeightedSample(pop, 1, createSeededRng(1), ZERO))).toBe(
      'empty_population',
    );
  });

  it('is reproducible through the engine and fails on missing classifications', () => {
    const run = (records: ReviewRecord[], runId: string) =>
      new QaSamplingEngine(new InMemoryReviewDataSource(records), () => NOW).execute({
        runId,
        strategy: 'risk_weighted',
        seed: 99,
        sampleSize: 3,
      });
    expect(run(pop, 'a').selected).toEqual(run([...pop].reverse(), 'b').selected);
    expect(code(() => run([...pop, rec('nr', { riskClassification: undefined })], 'c'))).toBe(
      'missing_risk_classification',
    );
  });
});

describe('targeted selection', () => {
  const pop = [
    rec('esc', { escalated: true }),
    rec('dis', { disputed: true }),
    rec('qa-fail', { riskIndicators: { previousQaFailure: true } }),
    rec('plain'),
  ];

  it('selects escalated and disputed reviews by default with rationale', () => {
    const s = targetedSample(pop, 10, createSeededRng(1), {
      runId: 'r',
      strategy: 'targeted',
      seed: 1,
    });
    expect(s.map((x) => x.reviewId).sort()).toEqual(['dis', 'esc']);
    expect(s.find((x) => x.reviewId === 'esc')!.rationale).toBe('targeted: escalated');
  });

  it('supports indicator flags, caps at the requested size, and rejects empty flags', () => {
    const s = targetedSample(pop, 1, createSeededRng(1), {
      runId: 'r',
      strategy: 'targeted',
      seed: 1,
      targetFlags: ['previousQaFailure', 'disputed'],
    });
    expect(s).toHaveLength(1);
    expect(['dis', 'qa-fail']).toContain(s[0].reviewId);
    expect(
      code(() =>
        targetedSample(pop, 1, createSeededRng(1), {
          runId: 'r',
          strategy: 'targeted',
          seed: 1,
          targetFlags: [],
        }),
      ),
    ).toBe('incompatible_config');
  });

  it('records no-match runs explicitly instead of failing', () => {
    const run = new QaSamplingEngine(
      new InMemoryReviewDataSource([rec('plain')]),
      () => NOW,
    ).execute({ runId: 't', strategy: 'targeted', seed: 1, sampleSize: 2 });
    expect(run.selected).toEqual([]);
    expect(run.notes[0]).toMatch(/only 0 record\(s\) qualified under targeted/);
  });
});
