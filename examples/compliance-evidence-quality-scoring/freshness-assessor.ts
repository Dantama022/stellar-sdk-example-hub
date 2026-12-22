import { EvidenceQualityInput, QualityThresholds } from './types';

export interface FreshnessResult {
  score: number;
  observationAgeMs: number;
  retrievalAgeMs: number;
  status: 'fresh' | 'aging' | 'stale' | 'invalid';
  explanation: string;
}

export function assessFreshness(
  input: EvidenceQualityInput,
  thresholds: QualityThresholds,
  assessedAt: string,
): FreshnessResult {
  const observed = Date.parse(input.observedAt);
  const retrieved = Date.parse(input.retrievedAt);
  const created = Date.parse(input.createdAt);
  const now = Date.parse(assessedAt);
  if (![observed, retrieved, created, now].every(Number.isFinite)) {
    return {
      score: 0,
      observationAgeMs: NaN,
      retrievalAgeMs: NaN,
      status: 'invalid',
      explanation: 'One or more evidence timestamps are invalid',
    };
  }

  const override = thresholds.categoryFreshnessOverrides?.[input.category];
  const freshLimit = override?.maxFreshAgeMs ?? thresholds.maxFreshAgeMs;
  const staleLimit = override?.maxStaleAgeMs ?? thresholds.maxStaleAgeMs;
  const observationAgeMs = now - observed;
  const retrievalAgeMs = now - retrieved;
  const effectiveAgeMs = Math.max(observationAgeMs, retrievalAgeMs, 0);

  const notes: string[] = [];
  if (created - observed > 60 * 1000) {
    notes.push('Observation timestamp substantially precedes creation timestamp');
  }
  if (retrieved < observed) {
    notes.push('Retrieval timestamp precedes observation timestamp');
  }

  let score: number;
  let status: FreshnessResult['status'];
  if (effectiveAgeMs <= freshLimit) {
    score = 100;
    status = 'fresh';
  } else if (effectiveAgeMs >= staleLimit) {
    score = 0;
    status = 'stale';
  } else {
    const ratio = (effectiveAgeMs - freshLimit) / Math.max(staleLimit - freshLimit, 1);
    score = Math.round(100 * (1 - ratio));
    status = 'aging';
  }

  return {
    score,
    observationAgeMs,
    retrievalAgeMs,
    status,
    explanation:
      `Effective age ${effectiveAgeMs}ms (observation ${observationAgeMs}ms, retrieval ${retrievalAgeMs}ms); ` +
      `fresh limit ${freshLimit}ms, stale limit ${staleLimit}ms` +
      (notes.length > 0 ? `; ${notes.join('; ')}` : ''),
  };
}
