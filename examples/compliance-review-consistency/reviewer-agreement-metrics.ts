import { ReviewConsistencyError, isComparable } from './review-decision-consistency';
import {
  AgreementMetrics,
  ComparisonGroup,
  GroupingResult,
  KappaResult,
  RateBreakdown,
  REVIEW_OUTCOMES,
  ReviewDecision,
  ReviewOutcome,
} from './types';

function pct(n: number, d: number): number {
  return Math.round((n / d) * 10000) / 100;
}

function unanimous(g: ComparisonGroup): boolean {
  return new Set(g.decisions.map((d) => d.outcome)).size === 1;
}

/**
 * Agreement metrics over comparable groups (two or more reviewers). Percentages are omitted
 * when the sample is below `criteria.minComparableGroups`.
 */
export function calculateAgreementMetrics(grouping: GroupingResult): AgreementMetrics {
  const min = grouping.criteria.minComparableGroups;
  const comparable = grouping.groups.filter(isComparable);
  const enough = comparable.length >= min;
  const notes = [
    'exactAgreementPct counts groups where every reviewer chose the same outcome.',
    'reviewerAgreement counts pairwise matches with other reviewers in the same group.',
    'Agreement measures consistency, not correctness.',
  ];
  if (!enough) {
    notes.unshift(
      `Insufficient sample: ${comparable.length} comparable group(s), ${min} required.`,
    );
  }
  if (comparable.some((g) => g.mixedPolicyVersions)) {
    notes.push(
      'Some groups mix policy versions; see byPolicyVersion and policy_version_mismatch disagreements.',
    );
  }

  const outcomeDistribution = Object.fromEntries(REVIEW_OUTCOMES.map((o) => [o, 0])) as Record<
    ReviewOutcome,
    number
  >;
  const reviewerTally = new Map<string, { comparisons: number; agreed: number }>();
  for (const g of comparable) {
    for (const d of g.decisions) outcomeDistribution[d.outcome]++;
    for (const a of g.decisions) {
      const t = reviewerTally.get(a.reviewerId) ?? { comparisons: 0, agreed: 0 };
      for (const b of g.decisions) {
        if (a.reviewerId === b.reviewerId) continue;
        t.comparisons++;
        if (a.outcome === b.outcome) t.agreed++;
      }
      reviewerTally.set(a.reviewerId, t);
    }
  }

  const breakdown = (keyOf: (g: ComparisonGroup) => string[]): Record<string, RateBreakdown> => {
    const acc = new Map<string, ComparisonGroup[]>();
    for (const g of comparable) for (const k of keyOf(g)) acc.set(k, [...(acc.get(k) ?? []), g]);
    return Object.fromEntries(
      [...acc]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, gs]) => [
          k,
          {
            comparableGroups: gs.length,
            agreementPct:
              gs.length >= min ? pct(gs.filter(unanimous).length, gs.length) : undefined,
          },
        ]),
    );
  };

  const agreed = comparable.filter(unanimous).length;
  return {
    status: enough ? 'ok' : 'insufficient_sample',
    notes,
    totalComparableGroups: comparable.length,
    totalComparableReviews: comparable.reduce((s, g) => s + g.decisions.length, 0),
    exactAgreementPct: enough ? pct(agreed, comparable.length) : undefined,
    disagreementFrequencyPct: enough
      ? pct(comparable.length - agreed, comparable.length)
      : undefined,
    reviewerAgreement: Object.fromEntries(
      [...reviewerTally]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([r, t]) => [
          r,
          {
            comparisons: t.comparisons,
            agreementPct: enough && t.comparisons ? pct(t.agreed, t.comparisons) : undefined,
          },
        ]),
    ),
    outcomeDistribution,
    byCategory: breakdown((g) => [g.category]),
    byPolicyVersion: breakdown((g) => (g.mixedPolicyVersions ? ['mixed'] : g.policyVersions)),
  };
}

/**
 * Cohen's kappa for two reviewers who both rated the same evidence records.
 * Assumptions: nominal outcomes, each item rated once by each reviewer, same policy version
 * for both ratings of an item (other pairs are excluded). Returns no kappa when the sample is
 * below `minPairs`, when every pair is incompatible, or when expected agreement is 1
 * (both reviewers used a single identical outcome), where kappa is undefined.
 */
export function cohensKappa(
  decisions: ReviewDecision[],
  reviewerA: string,
  reviewerB: string,
  minPairs: number,
): KappaResult {
  if (!reviewerA || !reviewerB || reviewerA === reviewerB) {
    throw new ReviewConsistencyError(
      'invalid_statistical_input',
      'Kappa needs two distinct reviewer ids',
    );
  }
  if (!Number.isInteger(minPairs) || minPairs < 1) {
    throw new ReviewConsistencyError(
      'invalid_statistical_input',
      'minPairs must be a positive integer',
    );
  }
  const completed = decisions.filter((d) => d.status === 'completed');
  for (const d of completed) {
    if (!(REVIEW_OUTCOMES as readonly string[]).includes(d.outcome)) {
      throw new ReviewConsistencyError('unsupported_outcome', `Unsupported outcome "${d.outcome}"`);
    }
  }
  const latest = (r: string) => {
    const m = new Map<string, ReviewDecision>();
    for (const d of completed
      .filter((x) => x.reviewerId === r)
      .sort((a, b) => Date.parse(a.decidedAt) - Date.parse(b.decidedAt))) {
      m.set(d.evidenceId, d);
    }
    return m;
  };
  const a = latest(reviewerA);
  const b = latest(reviewerB);
  const pairs: [ReviewOutcome, ReviewOutcome][] = [];
  let excludedPairs = 0;
  for (const [ev, da] of [...a].sort(([x], [y]) => x.localeCompare(y))) {
    const db = b.get(ev);
    if (!db) continue;
    if (da.policyId !== db.policyId || da.policyVersion !== db.policyVersion) excludedPairs++;
    else pairs.push([da.outcome, db.outcome]);
  }
  const base = { reviewerA, reviewerB, pairs: pairs.length, excludedPairs };
  if (!pairs.length && excludedPairs) {
    return {
      ...base,
      status: 'incompatible',
      reason: 'All shared items were decided under different policy versions',
    };
  }
  if (pairs.length < minPairs) {
    return {
      ...base,
      status: 'insufficient_sample',
      reason: `${pairs.length} paired item(s), ${minPairs} required`,
    };
  }
  const n = pairs.length;
  const po = pairs.filter(([x, y]) => x === y).length / n;
  let pe = 0;
  for (const o of REVIEW_OUTCOMES) {
    pe +=
      (pairs.filter(([x]) => x === o).length / n) * (pairs.filter(([, y]) => y === o).length / n);
  }
  const r4 = (x: number) => Math.round(x * 10000) / 10000;
  if (pe === 1) {
    return {
      ...base,
      status: 'degenerate',
      observedAgreement: r4(po),
      expectedAgreement: 1,
      reason: 'Expected agreement is 1; kappa is undefined',
    };
  }
  return {
    ...base,
    status: 'ok',
    observedAgreement: r4(po),
    expectedAgreement: r4(pe),
    kappa: r4((po - pe) / (1 - pe)),
    reason: `Computed over ${n} paired items`,
  };
}
