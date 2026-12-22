import {
  ComparisonCriteria,
  ComparisonGroup,
  ExcludedDecision,
  GroupingResult,
  REVIEW_OUTCOMES,
  ReviewDecision,
} from './types';

export const CONSISTENCY_NOTICE =
  'Application-level review quality analysis. Agreement is not proof of correctness, and disagreement rates are not evidence of reviewer misconduct or incompetence. Review decisions are not Stellar ledger facts.';

export class ReviewConsistencyError extends Error {
  constructor(
    public readonly code:
      | 'missing_reviewer'
      | 'duplicate_review'
      | 'unsupported_outcome'
      | 'invalid_input'
      | 'invalid_statistical_input'
      | 'duplicate_adjudication'
      | 'not_found'
      | 'invalid_transition'
      | 'not_independent',
    message: string,
  ) {
    super(message);
    this.name = 'ReviewConsistencyError';
  }
}

export const DEFAULT_CRITERIA: ComparisonCriteria = {
  groupBy: 'evidence',
  samePolicyVersionOnly: false,
  minRationaleLength: 20,
  requireSupportingRefs: true,
  recurringThreshold: 2,
  minComparableGroups: 3,
  minKappaPairs: 5,
  highDisagreementRate: 0.5,
};

/** Throws on structurally invalid input; returns frozen copies so originals cannot be mutated. */
export function validateDecisions(decisions: ReviewDecision[]): ReviewDecision[] {
  const seen = new Set<string>();
  return decisions.map((d) => {
    if (!d.reviewId?.trim())
      throw new ReviewConsistencyError('invalid_input', 'Decision requires reviewId');
    if (seen.has(d.reviewId)) {
      throw new ReviewConsistencyError('duplicate_review', `Duplicate review "${d.reviewId}"`);
    }
    seen.add(d.reviewId);
    if (!d.reviewerId?.trim()) {
      throw new ReviewConsistencyError(
        'missing_reviewer',
        `Review "${d.reviewId}" has no reviewerId`,
      );
    }
    if (!d.evidenceId?.trim()) {
      throw new ReviewConsistencyError('invalid_input', `Review "${d.reviewId}" has no evidenceId`);
    }
    if (!(REVIEW_OUTCOMES as readonly string[]).includes(d.outcome)) {
      throw new ReviewConsistencyError(
        'unsupported_outcome',
        `Review "${d.reviewId}" has unsupported outcome "${d.outcome}"`,
      );
    }
    if (!Number.isFinite(Date.parse(d.decidedAt))) {
      throw new ReviewConsistencyError(
        'invalid_input',
        `Review "${d.reviewId}" has invalid decidedAt`,
      );
    }
    if (d.confidence !== undefined && !(d.confidence >= 0 && d.confidence <= 1)) {
      throw new ReviewConsistencyError(
        'invalid_input',
        `Review "${d.reviewId}" confidence must be 0-1`,
      );
    }
    return Object.freeze({
      ...d,
      supportingEvidenceRefs: Object.freeze([...d.supportingEvidenceRefs]) as string[],
    });
  });
}

export function hasSufficientRationale(d: ReviewDecision, criteria: ComparisonCriteria): boolean {
  return (
    d.rationale.trim().length >= criteria.minRationaleLength &&
    (!criteria.requireSupportingRefs || d.supportingEvidenceRefs.length > 0)
  );
}

/**
 * Groups comparable completed decisions. Drafts and withdrawn decisions are excluded with a
 * reason. A reviewer's repeat decision on the same evidence keeps only the latest one.
 */
export function groupComparableDecisions(
  decisions: ReviewDecision[],
  criteria: Partial<ComparisonCriteria> = {},
): GroupingResult {
  const c = { ...DEFAULT_CRITERIA, ...criteria };
  const valid = validateDecisions(decisions);
  const excluded: ExcludedDecision[] = [];
  const latest = new Map<string, ReviewDecision>();
  for (const d of [...valid].sort(
    (a, b) =>
      Date.parse(a.decidedAt) - Date.parse(b.decidedAt) || a.reviewId.localeCompare(b.reviewId),
  )) {
    if (d.status !== 'completed') {
      excluded.push({ reviewId: d.reviewId, reason: `status is ${d.status}` });
      continue;
    }
    const key = `${d.reviewerId}|${d.evidenceId}|${c.samePolicyVersionOnly ? d.policyVersion : ''}`;
    const prev = latest.get(key);
    if (prev) excluded.push({ reviewId: prev.reviewId, reason: `superseded by ${d.reviewId}` });
    latest.set(key, d);
  }

  const buckets = new Map<string, ReviewDecision[]>();
  for (const d of latest.values()) {
    const base = c.groupBy === 'evidence' ? `evidence:${d.evidenceId}` : `category:${d.category}`;
    const key = c.samePolicyVersionOnly ? `${base}@${d.policyId}:${d.policyVersion}` : base;
    buckets.set(key, [...(buckets.get(key) ?? []), d]);
  }

  const groups: ComparisonGroup[] = [...buckets]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([groupKey, ds]) => {
      const sorted = ds.sort((a, b) => a.reviewId.localeCompare(b.reviewId));
      const policyVersions = uniq(sorted.map((d) => `${d.policyId}:${d.policyVersion}`));
      return {
        groupKey,
        category: sorted[0].category,
        evidenceIds: uniq(sorted.map((d) => d.evidenceId)),
        policyVersions,
        mixedPolicyVersions: policyVersions.length > 1,
        decisions: sorted,
      };
    });
  excluded.sort((a, b) => a.reviewId.localeCompare(b.reviewId));
  return { criteria: c, groups, excluded };
}

/** A group is comparable when at least two different reviewers decided in it. */
export function isComparable(g: ComparisonGroup): boolean {
  return new Set(g.decisions.map((d) => d.reviewerId)).size >= 2;
}

export function uniq(xs: string[]): string[] {
  return [...new Set(xs)].sort();
}
