import {
  DeletionEvaluation,
  LegalHold,
  RetentionAssignment,
  RetentionDecision,
  RetentionPolicy,
} from './types';

export interface RetentionReport {
  generatedAt: string;
  policies: RetentionPolicy[];
  assignments: RetentionAssignment[];
  holds: LegalHold[];
  activeHoldIds: string[];
  deletionEvaluations: DeletionEvaluation[];
  auditTrail: RetentionDecision[];
  applicationOnlyDisclaimer: string;
}

export function formatRetentionReportAsJson(report: RetentionReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatRetentionReportAsMarkdown(report: RetentionReport): string {
  const expired = report.assignments.filter(
    (a) => Date.parse(report.generatedAt) >= Date.parse(a.expirationDate),
  );
  const lines: string[] = [
    '# Stellar Compliance Evidence Retention & Legal Hold Report',
    '',
    `- Generated At: ${report.generatedAt}`,
    `- Policies: ${report.policies.length}`,
    `- Frozen Assignments: ${report.assignments.length}`,
    `- Expired Assignments: ${expired.length}`,
    `- Legal Holds: ${report.holds.length} (${report.activeHoldIds.length} active)`,
    `- Deletion Evaluations: ${report.deletionEvaluations.length}`,
    `- Audit Decisions: ${report.auditTrail.length}`,
    '',
    '## Retention Policies',
    '',
    ...report.policies.map(
      (p) =>
        `- ${p.policyId}@${p.policyVersion} (${p.policyStatus}): ${p.evidenceCategory}, ` +
        `${p.retentionDuration} ${p.retentionDurationUnit}, effective ${p.policyEffectiveDate}`,
    ),
    '',
    '## Frozen Retention Assignments',
    '',
    '| Evidence ID | Policy | Start (UTC) | Expiration (UTC) | Basis |',
    '| --- | --- | --- | --- | --- |',
    ...report.assignments.map(
      (a) =>
        `| ${a.evidenceId} | ${a.policyId}@${a.policyVersion} | ${a.retentionStartDate} | ${a.expirationDate} | ${a.startDateBasis} |`,
    ),
    '',
    '## Legal Holds',
    '',
    ...(report.holds.length > 0
      ? report.holds.map(
          (h) =>
            `- ${h.holdId} [${h.status}]: ${h.reason}; ` +
            `evidence=${h.evidenceIds.join(', ') || '-'}, accounts=${h.accountRefs.join(', ') || '-'}, ` +
            `tx=${h.transactionHashes.join(', ') || '-'}; approved by ${h.authorization.approver} ` +
            `(${h.authorization.approvalReference})`,
        )
      : ['- None']),
    '',
    '## Deletion Eligibility Decisions',
    '',
    ...report.deletionEvaluations.map(
      (d) =>
        `- ${d.requestId} (${d.evidenceId}): ${d.decision}, expired=${d.isExpired}, ` +
        `activeHolds=${d.applicableHoldIds.length}; ${d.explanation}`,
    ),
    '',
    '## Retention Audit Trail',
    '',
    ...report.auditTrail.map(
      (a) => `- ${a.decisionId} ${a.timestamp} [${a.kind}] ${a.actorId}: ${a.details}`,
    ),
    '',
    `> ${report.applicationOnlyDisclaimer}`,
    '',
  ];
  return lines.join('\n');
}
