import { hasSufficientRationale, isComparable, uniq } from './review-decision-consistency';
import {
  CategoryConsistency,
  ComparisonGroup,
  Disagreement,
  DisagreementType,
  GroupingResult,
  ReviewDecision,
} from './types';

const RETENTION_SIDE: Partial<Record<ReviewDecision['outcome'], 'retain' | 'archive'>> = {
  approved_for_retention: 'retain',
  recommended_for_archival: 'archive',
};

function make(
  type: DisagreementType,
  g: ComparisonGroup,
  ds: ReviewDecision[],
  explanation: string,
): Disagreement {
  return {
    disagreementId: `${type}:${g.groupKey}`,
    type,
    groupKey: g.groupKey,
    category: g.category,
    reviewIds: uniq(ds.map((d) => d.reviewId)),
    reviewerIds: uniq(ds.map((d) => d.reviewerId)),
    policyVersions: uniq(ds.map((d) => `${d.policyId}:${d.policyVersion}`)),
    explanation,
  };
}

function describe(ds: ReviewDecision[], pick: (d: ReviewDecision) => string): string {
  return ds.map((d) => `${d.reviewerId}=${pick(d)}`).join(', ');
}

/** Detects disagreements per group. Output order is deterministic. */
export function detectDisagreements(grouping: GroupingResult): Disagreement[] {
  const { criteria } = grouping;
  const out: Disagreement[] = [];
  const disagreeingPerCategory = new Map<string, ComparisonGroup[]>();

  for (const g of grouping.groups) {
    const ds = g.decisions;
    const weak = ds.filter((d) => !hasSufficientRationale(d, criteria));
    if (weak.length) {
      out.push(
        make(
          'insufficient_rationale',
          g,
          weak,
          `${weak.length} decision(s) lack sufficient rationale or supporting references: ${weak.map((d) => d.reviewId).join(', ')}`,
        ),
      );
    }
    if (!isComparable(g)) continue;

    const outcomes = uniq(ds.map((d) => d.outcome));
    if (outcomes.length > 1) {
      disagreeingPerCategory.set(g.category, [
        ...(disagreeingPerCategory.get(g.category) ?? []),
        g,
      ]);
      out.push(
        make('outcome_conflict', g, ds, `Different outcomes: ${describe(ds, (d) => d.outcome)}`),
      );
      const sides = ds.filter((d) => RETENTION_SIDE[d.outcome]);
      if (uniq(sides.map((d) => RETENTION_SIDE[d.outcome]!)).length > 1) {
        out.push(
          make(
            'retention_conflict',
            g,
            sides,
            `Conflicting retention recommendations: ${describe(sides, (d) => d.outcome)}`,
          ),
        );
      }
    }
    const assessed = ds.filter((d) => d.evidenceComplete !== undefined);
    if (uniq(assessed.map((d) => String(d.evidenceComplete))).length > 1) {
      out.push(
        make(
          'completeness_conflict',
          g,
          assessed,
          `Different completeness assessments: ${describe(assessed, (d) => (d.evidenceComplete ? 'complete' : 'incomplete'))}`,
        ),
      );
    }
    if (g.mixedPolicyVersions) {
      out.push(
        make(
          'policy_version_mismatch',
          g,
          ds,
          `Decisions made under different policy versions: ${describe(ds, (d) => `${d.policyId}:${d.policyVersion}`)}`,
        ),
      );
    }
  }

  for (const [category, gs] of [...disagreeingPerCategory].sort(([a], [b]) => a.localeCompare(b))) {
    if (gs.length >= criteria.recurringThreshold) {
      const all = gs.flatMap((g) => g.decisions);
      out.push({
        disagreementId: `recurring_category_disagreement:${category}`,
        type: 'recurring_category_disagreement',
        groupKey: `category:${category}`,
        category,
        reviewIds: uniq(all.map((d) => d.reviewId)),
        reviewerIds: uniq(all.map((d) => d.reviewerId)),
        policyVersions: uniq(all.map((d) => `${d.policyId}:${d.policyVersion}`)),
        explanation: `${gs.length} groups in "${category}" have outcome disagreements (threshold ${criteria.recurringThreshold})`,
      });
    }
  }
  return out.sort((a, b) => a.disagreementId.localeCompare(b.disagreementId));
}

/**
 * Per-category consistency. Many distinct reviewers disagreeing suggests the policy is
 * ambiguous; one reviewer in most disagreements suggests looking at that reviewer's
 * interpretation. Neither is a verdict on competence.
 */
export function analyzeReviewerConsistency(grouping: GroupingResult): CategoryConsistency[] {
  const cats = new Map<string, ComparisonGroup[]>();
  for (const g of grouping.groups.filter(isComparable)) {
    cats.set(g.category, [...(cats.get(g.category) ?? []), g]);
  }
  return [...cats]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([category, gs]) => {
      const disagreeing = gs.filter((g) => uniq(g.decisions.map((d) => d.outcome)).length > 1);
      const rate = disagreeing.length / gs.length;
      const involvement = new Map<string, number>();
      for (const g of disagreeing) {
        for (const r of uniq(g.decisions.map((d) => d.reviewerId))) {
          involvement.set(r, (involvement.get(r) ?? 0) + 1);
        }
      }
      // A reviewer "concentrates" disagreement when they hold the minority outcome in most groups.
      const minority = new Map<string, number>();
      for (const g of disagreeing) {
        const counts = new Map<string, number>();
        for (const d of g.decisions) counts.set(d.outcome, (counts.get(d.outcome) ?? 0) + 1);
        const max = Math.max(...counts.values());
        for (const d of g.decisions) {
          if (counts.get(d.outcome)! < max)
            minority.set(d.reviewerId, (minority.get(d.reviewerId) ?? 0) + 1);
        }
      }
      const top = [...minority].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      let pattern: CategoryConsistency['pattern'] = 'none';
      let concentratedReviewerId: string | undefined;
      if (disagreeing.length) {
        // With two reviewers per group nobody holds a minority, so divergence cannot be attributed.
        const concentrated =
          !!top && top[1] / disagreeing.length >= 0.75 && disagreeing.length >= 2;
        const broad = minority.size >= 3 || (involvement.size >= 3 && !concentrated);
        if (concentrated && !broad) {
          pattern = 'concentrated_on_one_reviewer';
          concentratedReviewerId = top[0];
        } else if (broad && !concentrated) pattern = 'possible_policy_ambiguity';
        else pattern = 'mixed';
      }
      return {
        category,
        comparableGroups: gs.length,
        disagreeingGroups: disagreeing.length,
        disagreementRate: Math.round(rate * 1000) / 1000,
        highDisagreement: rate > grouping.criteria.highDisagreementRate,
        reviewersInvolved: [...involvement.keys()].sort(),
        pattern,
        concentratedReviewerId,
      };
    });
}
