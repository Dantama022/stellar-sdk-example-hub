import { AppealWorkflow } from './appeal-workflow';
import { Appeal, ReviewDecision } from './types';

export interface AppealReport {
  generatedAt: string;
  originalDecision: Pick<
    ReviewDecision,
    'decisionId' | 'outcome' | 'conditions' | 'reviewerId' | 'completedAt' | 'evidence'
  >;
  appeal: Appeal;
  overdue: boolean;
  outstandingActions: string[];
}

function outstandingActions(appeal: Appeal): string[] {
  switch (appeal.status) {
    case 'submitted':
    case 'eligibility_check':
      return ['Complete the eligibility check.'];
    case 'accepted':
      return ['Assign an independent reviewer.'];
    case 'under_review':
      return ['Reviewer to reconsider the decision.'];
    case 'additional_evidence_requested':
      return ['Submitter to provide the requested evidence.'];
    default:
      return [
        ...appeal.downstreamTasks.map((t) => `${t.type}: ${t.verificationId ?? t.decisionId}`),
        ...(appeal.status === 'closed' ? [] : ['Close the appeal.']),
      ];
  }
}

export function buildAppealReport(
  workflow: AppealWorkflow,
  appealId: string,
  generatedAt: string,
): AppealReport {
  const appeal = workflow.getAppeal(appealId);
  const d = workflow.getDecision(appeal.decisionId);
  return {
    generatedAt,
    originalDecision: {
      decisionId: d.decisionId,
      outcome: d.outcome,
      conditions: d.conditions,
      reviewerId: d.reviewerId,
      completedAt: d.completedAt,
      evidence: d.evidence,
    },
    appeal,
    overdue: workflow.findOverdue(generatedAt).some((a) => a.appealId === appealId),
    outstandingActions: outstandingActions(appeal),
  };
}

export function formatAppealReport(report: AppealReport): string {
  const { appeal, originalDecision } = report;
  const list = (items: string[]): string[] =>
    items.length ? items.map((i) => `  - ${i}`) : ['  (none)'];
  return [
    `Appeal ${appeal.appealId} [${appeal.status}]${report.overdue ? ' OVERDUE' : ''}`,
    `Original decision: ${originalDecision.decisionId} (${originalDecision.outcome}) by ${originalDecision.reviewerId}`,
    `Grounds: ${appeal.grounds.join(', ')}`,
    'Eligibility:',
    ...list(
      appeal.eligibility?.checks.map(
        (c) => `${c.passed ? 'PASS' : 'FAIL'} ${c.rule}: ${c.explanation}`,
      ) ?? [],
    ),
    'Submitted evidence:',
    ...list(appeal.evidence.map((e) => `${e.evidenceId}@${e.revisionId} (${e.kind})`)),
    'Reviewer assignments:',
    ...list(
      appeal.assignments.map(
        (a) => `${a.reviewerId}${a.override ? ` (override: ${a.override.reason})` : ''}`,
      ),
    ),
    'Reconsideration history:',
    ...list(appeal.reconsiderations.map((r) => `${r.decidedAt} ${r.outcome} by ${r.reviewerId}`)),
    `Final outcome: ${appeal.finalOutcome ?? 'none'}`,
    `Effective decision: ${appeal.impact?.effectiveOutcome ?? originalDecision.outcome}` +
      (appeal.impact?.changesEffectiveDecision ? ' (changed)' : ' (unchanged)'),
    `Revalidation required: ${appeal.impact?.verificationIdsToRevalidate.join(', ') || 'none'}`,
    'Outstanding actions:',
    ...list(report.outstandingActions),
  ].join('\n');
}
