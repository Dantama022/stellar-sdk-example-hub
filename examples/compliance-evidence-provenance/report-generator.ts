import { ProvenanceReport } from './types';

export function formatProvenanceReportJson(report: ProvenanceReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatProvenanceReportMarkdown(report: ProvenanceReport): string {
  const lines = [
    `# Evidence Provenance & Integrity Report (${report.decisionId})`,
    '',
    `- **Generated At**: ${report.generatedAt}`,
    `- **Total Evidence Items**: ${report.totalEvidenceItems}`,
    `- **Verified**: ${report.verifiedCount}`,
    `- **Tampered**: ${report.tamperedCount}`,
    `- **Missing**: ${report.missingCount}`,
    `- **Chain Complete**: ${report.chainComplete ? 'Yes' : 'No'}`,
    '',
    '## Verification Results',
  ];

  for (const r of report.verificationResults) {
    lines.push(`- **${r.evidenceId}** (v${r.version}) [${r.status}]: ${r.message}`);
  }

  return lines.join('\n');
}
