import { DecisionSupportReport } from './reviewer-decision-support';

export function formatDecisionSupportReport(report: DecisionSupportReport): string {
  const list = (items: string[]): string[] =>
    items.length ? items.map((i) => `  - ${i}`) : ['  (none)'];
  return [
    `Evidence assessment for appeal ${report.appealId} at ${report.generatedAt}`,
    report.notice,
    `Grounds: ${report.grounds.join(', ')}`,
    `Original decision ${report.originalDecision.decisionId}: ${report.originalDecision.outcome}`,
    `  Reasoning: ${report.originalDecision.reasoning}`,
    'Evidence inventory:',
    ...list(
      report.inventory.map(
        (e) =>
          `${e.evidenceKey} [${e.origin}] ${e.submitted.evidenceType} from ${e.submitted.provenance?.sourceSystem ?? 'unknown source'}`,
      ),
    ),
    'Comparisons:',
    ...list(report.comparisons.map((c) => `${c.evidenceKey} (${c.kinds.join(', ')})`)),
    'Criteria:',
    ...list(
      report.assessments.flatMap((a) =>
        a.results.map((r) => `${a.evidenceKey} ${r.criterion}: ${r.result} - ${r.explanation}`),
      ),
    ),
    'Supporting information:',
    ...list(report.supportingInformation),
    'Contradictory information:',
    ...list(report.contradictoryInformation),
    'Evidence gaps:',
    ...list(report.evidenceGaps),
    'Questions for the reviewer:',
    ...list(report.reviewerQuestions),
    `Manual review required: ${report.manualReviewRequired ? 'yes' : 'no'}`,
  ].join('\n');
}
