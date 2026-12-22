import { createHash } from 'crypto';
import {
  PopulationCriteria,
  PopulationGrouping,
  ReviewRecord,
  SamplingConfig,
  SamplingPopulation,
} from './types';

export const QA_SAMPLING_NOTICE =
  'Application-level QA sampling only, not a Stellar protocol feature. Coverage figures are descriptive. Risk-weighted and targeted samples are not statistically representative, and unselected reviews are not thereby concluded compliant.';

export type QaSamplingErrorCode =
  | 'empty_population'
  | 'invalid_sample_size'
  | 'missing_risk_classification'
  | 'duplicate_review'
  | 'invalid_seed'
  | 'insufficient_independent_reviewers'
  | 'population_changed'
  | 'duplicate_run'
  | 'incompatible_config'
  | 'not_found'
  | 'invalid_transition';

export class QaSamplingError extends Error {
  constructor(
    public readonly code: QaSamplingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'QaSamplingError';
  }
}

export const DEFAULT_POPULATION_CRITERIA: PopulationCriteria = {
  includeStatuses: ['completed'],
  requireRiskClassification: false,
};

export type Rng = () => number;

/** mulberry32: small, well-known seedable PRNG. Same seed, same sequence. */
export function createSeededRng(seed: number): Rng {
  validateSeed(seed);
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function validateSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new QaSamplingError(
      'invalid_seed',
      `Seed must be an integer in [0, 2^32-1], got ${seed}`,
    );
  }
}

export function groupKey(r: ReviewRecord, by: PopulationGrouping): string {
  switch (by) {
    case 'category':
      return r.category;
    case 'outcome':
      return r.outcome;
    case 'policyVersion':
      return `${r.policyId}:${r.policyVersion}`;
    case 'risk':
      return r.riskClassification ?? 'unclassified';
  }
}

export function fingerprint(records: ReviewRecord[]): string {
  const h = createHash('sha256');
  for (const r of [...records].sort((a, b) => a.reviewId.localeCompare(b.reviewId))) {
    h.update(`${r.reviewId}|${r.status}|${r.completedAt}\n`);
  }
  return h.digest('hex');
}

/** Builds the eligible population. Records are sorted by reviewId so draws do not depend on source order. */
export function buildPopulation(
  source: ReviewRecord[],
  criteria: Partial<PopulationCriteria> = {},
): SamplingPopulation {
  const c = { ...DEFAULT_POPULATION_CRITERIA, ...criteria };
  const seen = new Set<string>();
  const records: ReviewRecord[] = [];
  const excluded: { reviewId: string; reason: string }[] = [];
  const from = c.completedFrom ? Date.parse(c.completedFrom) : -Infinity;
  const to = c.completedTo ? Date.parse(c.completedTo) : Infinity;
  for (const r of source) {
    if (seen.has(r.reviewId)) {
      throw new QaSamplingError(
        'duplicate_review',
        `Duplicate review id "${r.reviewId}" in data source`,
      );
    }
    seen.add(r.reviewId);
    const at = Date.parse(r.completedAt);
    let reason: string | undefined;
    if (!c.includeStatuses.includes(r.status)) reason = `status ${r.status}`;
    else if (c.categories && !c.categories.includes(r.category))
      reason = `category ${r.category} out of scope`;
    else if (!(at >= from && at <= to)) reason = 'completed outside population window';
    else if (c.requireRiskClassification && !r.riskClassification)
      reason = 'missing risk classification';
    if (reason) excluded.push({ reviewId: r.reviewId, reason });
    else records.push(Object.freeze({ ...r }));
  }
  records.sort((a, b) => a.reviewId.localeCompare(b.reviewId));
  excluded.sort((a, b) => a.reviewId.localeCompare(b.reviewId));
  const groups = {} as SamplingPopulation['groups'];
  for (const by of ['category', 'outcome', 'policyVersion', 'risk'] as PopulationGrouping[]) {
    groups[by] = {};
    for (const r of records) groups[by][groupKey(r, by)] = (groups[by][groupKey(r, by)] ?? 0) + 1;
  }
  return {
    criteria: c,
    records,
    totalEligible: records.length,
    excluded,
    fingerprint: fingerprint(records),
    groups,
  };
}

/** Resolves the requested sample size. Requests above the population select the whole population. */
export function resolveSampleSize(config: SamplingConfig, populationSize: number): number {
  const hasSize = config.sampleSize !== undefined;
  const hasProp = config.proportion !== undefined;
  if (hasSize === hasProp) {
    throw new QaSamplingError(
      'incompatible_config',
      'Provide exactly one of sampleSize or proportion',
    );
  }
  if (hasSize) {
    if (!Number.isInteger(config.sampleSize) || config.sampleSize! < 1) {
      throw new QaSamplingError(
        'invalid_sample_size',
        `sampleSize must be a positive integer, got ${config.sampleSize}`,
      );
    }
    return config.sampleSize!;
  }
  const p = config.proportion!;
  if (!(p > 0 && p <= 1)) {
    throw new QaSamplingError('invalid_sample_size', `proportion must be in (0, 1], got ${p}`);
  }
  return Math.max(1, Math.ceil(p * populationSize));
}

/** Partial Fisher-Yates: k distinct items, order determined by rng. */
export function drawWithoutReplacement<T>(items: T[], k: number, rng: Rng): T[] {
  const a = [...items];
  const n = Math.min(k, a.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}
