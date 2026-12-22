/**
 * Compliance review decision appeals and reconsideration (ISSUE-537).
 *
 * Run: npx ts-node examples/compliance/appeals/index.ts [--json]
 */
import { AppealReport, buildAppealReport, formatAppealReport } from './appeal-report';
import { AppealWorkflow } from './appeal-workflow';
import {
  config,
  independent,
  lead,
  makeDecision,
  newEvidence,
  originalEvidence,
  reviewers,
  submitter,
} from './fixtures';
import { AppealSubmission } from './types';

export * from './types';
export * from './errors';
export * from './lifecycle';
export * from './appeal-eligibility';
export * from './reviewer-assignment';
export * from './appeal-impact-analyzer';
export * from './appeal-workflow';
export * from './appeal-report';

export function runAppealDemo(): Record<string, AppealReport> {
  let now = '2026-12-05T00:00:00.000Z';
  const ids = ['eligible', 'late', 'more', 'overturn', 'modify', 'withdraw', 'overdue'];
  const workflow = new AppealWorkflow(
    config,
    ids.map((id) =>
      makeDecision(id, id === 'late' ? { completedAt: '2026-10-01T00:00:00.000Z' } : {}),
    ),
    reviewers,
    () => now,
  );

  const submit = (decisionId: string, overrides: Partial<AppealSubmission> = {}): string => {
    const { appealId } = workflow.submit({
      decisionId,
      grounds: ['new_information'],
      explanation: 'A record unavailable at review time shows the destination.',
      evidence: [newEvidence],
      submittedBy: submitter,
      ...overrides,
    });
    workflow.checkEligibility(appealId);
    return appealId;
  };
  const assign = (appealId: string): void => {
    workflow.assignReviewer(appealId, independent.actorId, lead);
  };

  const eligible = submit('eligible');
  const ineligible = submit('late');

  const more = submit('more');
  assign(more);
  workflow.reconsider(more, independent, {
    outcome: 'additional_evidence_requested',
    reason: 'The destination record needs its source.',
    evidence: [],
  });
  workflow.addEvidence(more, submitter, [{ ...newEvidence, evidenceId: 'ev-source' }]);

  const overturned = submit('overturn');
  assign(overturned);
  workflow.reconsider(overturned, independent, {
    outcome: 'overturned',
    revisedOutcome: 'approved',
    reason: 'New record resolves the destination finding.',
    evidence: [originalEvidence, newEvidence],
  });
  workflow.close(overturned, lead, 'Outcome recorded.');

  const modified = submit('modify');
  assign(modified);
  workflow.reconsider(modified, independent, {
    outcome: 'modified',
    revisedOutcome: 'approved',
    revisedConditions: ['Revalidate the destination before release.'],
    affectedVerificationIds: ['ver-destination'],
    reason: 'Approval is acceptable only with destination revalidation.',
    evidence: [newEvidence],
  });

  const withdrawn = submit('withdraw');
  assign(withdrawn);
  workflow.withdraw(withdrawn, submitter, 'Submitter no longer contests the decision.');

  const overdue = submit('overdue');
  assign(overdue);

  now = '2026-12-30T00:00:00.000Z';
  const scenarios = { eligible, ineligible, more, overturned, modified, withdrawn, overdue };
  return Object.fromEntries(
    Object.entries(scenarios).map(([name, id]) => [name, buildAppealReport(workflow, id, now)]),
  );
}

if (require.main === module) {
  const reports = runAppealDemo();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    for (const [name, report] of Object.entries(reports)) {
      console.log(`\n=== ${name} ===\n${formatAppealReport(report)}`);
    }
  }
}
