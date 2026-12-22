import { LifecycleComplianceReport } from './types';

export function formatLifecycleReportJson(report: LifecycleComplianceReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatLifecycleReportMarkdown(report: LifecycleComplianceReport): string {
  const lines = [
    `# Evidence Lifecycle & Retention Compliance Report (${report.reportId})`,
    '',
    `- **Generated At**: ${report.generatedAt}`,
    `- **Total Records**: ${report.totalRecords}`,
    `- **Active**: ${report.activeCount}`,
    `- **Under Legal Hold**: ${report.underLegalHoldCount}`,
    `- **Archived**: ${report.archivedCount}`,
    `- **Eligible for Disposal**: ${report.eligibleForDisposalCount}`,
    `- **Disposed**: ${report.disposedCount}`,
    '',
    '## Audit Events',
  ];

  for (const ev of report.auditEvents) {
    lines.push(
      `- [${ev.allowed ? 'ALLOWED' : 'BLOCKED'}] **${ev.evidenceId}** ${ev.action} by ${ev.actor}: ${ev.reason}`
    );
  }

  return lines.join('\n');
}
