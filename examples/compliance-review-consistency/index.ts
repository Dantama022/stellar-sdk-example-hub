/**
 * Stellar Transaction Compliance Evidence Review Decision Consistency and Inter-Reviewer
 * Agreement Analyzer (ISSUE-525).
 *
 * Run: npx ts-node examples/compliance-review-consistency/index.ts
 */
import { detectDisagreements } from './review-disagreement-detection';
import { groupComparableDecisions } from './review-decision-consistency';
import { AdjudicationManager } from './review-adjudication';
import { generateConsistencyReport } from './review-consistency-report';
import { ReviewDecision, ReviewOutcome } from './types';

export * from './types';
export * from './review-decision-consistency';
export * from './review-disagreement-detection';
export * from './reviewer-agreement-metrics';
export * from './review-adjudication';
export * from './review-consistency-report';

function decision(
  reviewId: string,
  evidenceId: string,
  reviewerId: string,
  outcome: ReviewOutcome,
  policyVersion = '3',
): ReviewDecision {
  return {
    reviewId,
    evidenceId,
    reviewerId,
    outcome,
    category: 'payment-retention',
    decidedAt: '2026-11-20T10:00:00.000Z',
    policyId: 'retention-policy',
    policyVersion,
    rationale: 'Synthetic rationale referencing retention policy clause 4.2.',
    supportingEvidenceRefs: [`ref-${evidenceId}`],
    status: 'completed',
  };
}

export function runDemo(): void {
  const now = '2026-12-01T09:00:00.000Z';
  const decisions: ReviewDecision[] = [];
  const a: ReviewOutcome[] = [
    'approved_for_retention',
    'approved_for_retention',
    'recommended_for_archival',
    'approved_for_retention',
    'additional_information_required',
    'approved_for_retention',
  ];
  const b: ReviewOutcome[] = [
    'approved_for_retention',
    'recommended_for_archival',
    'recommended_for_archival',
    'approved_for_retention',
    'additional_information_required',
    'approved_for_retention',
  ];
  a.forEach((o, i) => decisions.push(decision(`rv-a-${i}`, `ev-${i}`, 'rev-ana', o)));
  b.forEach((o, i) => decisions.push(decision(`rv-b-${i}`, `ev-${i}`, 'rev-ben', o)));
  decisions.push({
    ...decision('rv-c-0', 'ev-0', 'rev-cy', 'rejected_invalid'),
    status: 'withdrawn',
  });

  const grouping = groupComparableDecisions(decisions);
  const disagreements = detectDisagreements(grouping);
  const adjudication = new AdjudicationManager(decisions, () => now);
  const conflict = disagreements.find((d) => d.type === 'retention_conflict');
  if (conflict) {
    const c = adjudication.flag(conflict, 'qa-lead');
    adjudication.assign(c.caseId, 'rev-dee', 'qa-lead');
    adjudication.decide(c.caseId, {
      adjudicatorId: 'rev-dee',
      outcome: 'approved_for_retention',
      rationale: 'Retention clause 4.2 applies; archival threshold not met.',
      overrideReason: 'Archival recommendation predates the 30-day hold extension.',
    });
  }
  const report = generateConsistencyReport(decisions, {
    adjudication,
    kappaPairs: [['rev-ana', 'rev-ben']],
    now,
  });
  console.log(
    JSON.stringify(
      {
        metrics: report.metrics,
        kappa: report.kappa,
        disagreements: report.disagreements,
        adjudications: report.adjudications,
      },
      null,
      2,
    ),
  );
}

if (require.main === module) {
  runDemo();
}
