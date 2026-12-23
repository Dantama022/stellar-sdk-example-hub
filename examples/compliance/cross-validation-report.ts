import { CrossValidationReport } from './evidence-cross-validator';

export function formatCrossValidationReportJson(report: CrossValidationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatCrossValidationReportTerminal(report: CrossValidationReport): string {
  const lines: string[] = [];
  lines.push('=== Evidence Cross-Validation Report ===');
  lines.push(`Report: ${report.reportId}`);
  lines.push(`Timestamp: ${report.timestamp}`);
  lines.push(`Overall status: ${report.overallStatus.toUpperCase()}`);
  lines.push(`Sources: ${report.evidenceSources.map((s) => `${s.sourceId}(${s.authority})`).join(', ')}`);
  lines.push('');
  lines.push('Field comparisons:');
  for (const field of report.fieldResults) {
    lines.push(`- [${field.status}] ${field.field}: ${field.message}`);
  }
  lines.push('');
  lines.push(`Discrepancies: ${report.summary.total} (blocking: ${report.summary.blocking})`);
  for (const d of report.discrepancies) {
    lines.push(`- [${d.severity}/${d.category}] ${d.explanation}`);
  }
  if (report.unavailableEvidence.length > 0) {
    lines.push('');
    lines.push('Unavailable evidence:');
    for (const u of report.unavailableEvidence) lines.push(`- ${u.evidenceId}: ${u.reason}`);
  }
  if (report.recommendedInvestigationSteps.length > 0) {
    lines.push('');
    lines.push('Recommended investigation steps:');
    for (const step of report.recommendedInvestigationSteps) lines.push(`- ${step}`);
  }
  lines.push('');
  lines.push('Note: Source agreement does not by itself establish correctness; authoritative on-chain facts take precedence for on-chain fields.');
  return lines.join('\n');
}
