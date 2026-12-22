import { CONSISTENCY_NOTICE, groupComparableDecisions, uniq } from './review-decision-consistency';
import { analyzeReviewerConsistency, detectDisagreements } from './review-disagreement-detection';
import { calculateAgreementMetrics, cohensKappa } from './reviewer-agreement-metrics';
import { AdjudicationManager } from './review-adjudication';
import { ComparisonCriteria, ConsistencyReport, ReviewDecision } from './types';

export function generateConsistencyReport(
  decisions: ReviewDecision[],
  options: {
    criteria?: Partial<ComparisonCriteria>;
    adjudication?: AdjudicationManager;
    kappaPairs?: [string, string][];
    now: string;
  },
): ConsistencyReport {
  const grouping = groupComparableDecisions(decisions, options.criteria);
  const disagreements = detectDisagreements(grouping);
  const cases = options.adjudication?.listCases() ?? [];
  const flagged = new Set(cases.map((c) => c.disagreementId));
  const included = grouping.groups.flatMap((g) => g.decisions);
  return {
    generatedAt: options.now,
    notice: CONSISTENCY_NOTICE,
    scope: {
      criteria: grouping.criteria,
      groups: grouping.groups.length,
      excluded: grouping.excluded,
    },
    evidenceIds: uniq(included.map((d) => d.evidenceId)),
    reviewIds: uniq(included.map((d) => d.reviewId)),
    reviewerIds: uniq(included.map((d) => d.reviewerId)),
    policyVersions: uniq(included.map((d) => `${d.policyId}:${d.policyVersion}`)),
    metrics: calculateAgreementMetrics(grouping),
    kappa: (options.kappaPairs ?? []).map(([a, b]) =>
      cohensKappa(decisions, a, b, grouping.criteria.minKappaPairs),
    ),
    disagreements,
    consistency: analyzeReviewerConsistency(grouping),
    originalDecisions: [...decisions]
      .sort((a, b) => a.reviewId.localeCompare(b.reviewId))
      .map((d) => ({ ...d })),
    adjudications: cases,
    unresolvedCaseIds: cases
      .filter((c) => c.status !== 'resolved' && c.status !== 'closed')
      .map((c) => c.caseId),
    unflaggedDisagreementIds: disagreements
      .filter((d) => !flagged.has(d.disagreementId))
      .map((d) => d.disagreementId),
  };
}
