import { QaSamplingError, Rng, drawWithoutReplacement } from './qa-sampling-model';
import { RISK_INDICATORS, ReviewRecord, RiskWeights, SamplingConfig, Selection } from './types';

export const DEFAULT_RISK_WEIGHTS: RiskWeights = {
  classification: { low: 1, medium: 2, high: 4, critical: 8 },
  indicators: {
    reviewerDisagreement: 3,
    policyConflict: 3,
    missingDocumentation: 2,
    previousQaFailure: 4,
    complexDecision: 1,
  },
};

export function riskWeight(
  r: ReviewRecord,
  weights: RiskWeights,
): { weight: number; factors: string[] } {
  if (!r.riskClassification) {
    throw new QaSamplingError(
      'missing_risk_classification',
      `Review "${r.reviewId}" has no risk classification`,
    );
  }
  let weight = weights.classification[r.riskClassification];
  const factors = [`${r.riskClassification} risk (+${weight})`];
  for (const ind of RISK_INDICATORS) {
    if (r.riskIndicators?.[ind] && weights.indicators[ind]) {
      weight += weights.indicators[ind];
      factors.push(`${ind} (+${weights.indicators[ind]})`);
    }
  }
  if (!Number.isFinite(weight) || weight < 0) {
    throw new QaSamplingError(
      'incompatible_config',
      `Invalid weight ${weight} for "${r.reviewId}"`,
    );
  }
  return { weight, factors };
}

/**
 * Weighted sampling without replacement: draw one proportional to weight, remove it, repeat.
 * Zero-weight records are never selected.
 */
export function riskWeightedSample(
  records: ReviewRecord[],
  k: number,
  rng: Rng,
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
): Selection[] {
  const pool = records.map((r) => ({ r, ...riskWeight(r, weights) })).filter((x) => x.weight > 0);
  if (!pool.length)
    throw new QaSamplingError('empty_population', 'All records have zero risk weight');
  const out: Selection[] = [];
  while (out.length < k && pool.length) {
    const total = pool.reduce((s, x) => s + x.weight, 0);
    let target = rng() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      target -= pool[i].weight;
      if (target < 0) {
        idx = i;
        break;
      }
    }
    const [pick] = pool.splice(idx, 1);
    out.push({
      reviewId: pick.r.reviewId,
      weight: pick.weight,
      rationale: `risk-weighted draw (weight ${pick.weight} of ${total} remaining): ${pick.factors.join(', ')}`,
    });
  }
  return out;
}

function matchedFlags(
  r: ReviewRecord,
  flags: NonNullable<SamplingConfig['targetFlags']>,
): string[] {
  return flags.filter((f) =>
    f === 'escalated' || f === 'disputed' ? r[f] : r.riskIndicators?.[f],
  );
}

/** Selects records carrying any target flag; random among them if more match than requested. */
export function targetedSample(
  records: ReviewRecord[],
  k: number,
  rng: Rng,
  config: SamplingConfig,
): Selection[] {
  const flags = config.targetFlags ?? ['escalated', 'disputed'];
  if (!flags.length)
    throw new QaSamplingError('incompatible_config', 'targeted strategy needs targetFlags');
  const matched = records.filter((r) => matchedFlags(r, flags).length);
  return drawWithoutReplacement(matched, k, rng).map((r) => ({
    reviewId: r.reviewId,
    rationale: `targeted: ${matchedFlags(r, flags).join(', ')}`,
  }));
}
