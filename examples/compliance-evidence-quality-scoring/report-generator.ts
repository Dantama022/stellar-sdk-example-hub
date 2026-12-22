import { BatchQualitySummary, EvidenceQualityAssessment } from './types';

export interface QualityReport {
  summary: BatchQualitySummary;
  assessments: EvidenceQualityAssessment[];
}

export function generateQualityReport(
  assessments: EvidenceQualityAssessment[],
  summary: BatchQualitySummary,
): QualityReport {
  return { summary, assessments };
}

export function formatQualityReportAsJson(report: QualityReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatQualityReportAsMarkdown(report: QualityReport): string {
  const { summary, assessments } = report;
  const lines: string[] = [
    '# Stellar Compliance Evidence Quality & Reliability Assessment',
    '',
    `- Assessed At: ${summary.assessedAt}`,
    `- Rule Version: ${summary.assessmentRuleVersion}`,
    `- Evidence Records: ${summary.totalRecords}`,
    `- Average Quality Score: ${summary.averageScore}`,
    `- Accepted: ${summary.byReviewStatus.accepted}`,
    `- Review Required: ${summary.byReviewStatus.review_required}`,
    `- Pending Verification: ${summary.byReviewStatus.pending_verification}`,
    `- Rejected: ${summary.byReviewStatus.rejected}`,
    '',
    '## Evidence Assessments',
    '',
    '| Evidence ID | Source | Reliability | Score | Review Status | Integrity | Consistency |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...assessments.map(
      (a) =>
        `| ${a.evidenceId} | ${a.source} | ${a.sourceReliability} | ${a.qualityScore} | ${a.reviewStatus} | ${a.integrityVerificationResult} | ${a.consistencyVerificationResult} |`,
    ),
    '',
    '## Dimension Breakdown',
    '',
    ...assessments.flatMap((a) => [
      `### ${a.evidenceId}`,
      '',
      ...a.dimensions.map(
        (d) =>
          `- ${d.dimension}: ${d.score}/100 (weight ${d.weight}, ${d.status}) — ${d.explanation}`,
      ),
      `- Review reasons: ${a.reviewReasons.join('; ')}`,
      '',
    ]),
    '## Remediation Recommendations',
    '',
    ...(summary.recommendations.length > 0
      ? Array.from(new Set(summary.recommendations.map((r) => r.action))).map(
          (action, index) => `${index + 1}. ${action}`,
        )
      : ['- None']),
    '',
    `> ${assessments[0]?.applicationOnlyDisclaimer ?? ''}`,
    '',
  ];
  return lines.join('\n');
}
