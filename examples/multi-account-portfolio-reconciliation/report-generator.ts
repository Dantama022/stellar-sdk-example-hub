import { ReconciliationReport } from './types';

export const RECONCILIATION_DISCLAIMER =
  'Reconciliation accuracy depends on the completeness of supplied expected balances. A discrepancy does not automatically indicate theft or unauthorized activity. This example is strictly read-only.';

export function formatReconciliationReportAsJson(report: ReconciliationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatReconciliationReportAsConsole(report: ReconciliationReport): string {
  const lines: string[] = [
    '=== Multi-Account Portfolio Reconciliation Report ===',
    `Network:      ${report.network}`,
    `Generated:    ${report.generatedAt}`,
    `Accounts:     ${report.accountsSucceeded}/${report.accountsConfigured} succeeded (${report.accountsFailed} failed)`,
    `Items:        ${report.items.length}`,
  ];

  for (const item of report.items) {
    lines.push(
      `  - [${item.status.toUpperCase()}] ${item.accountId} | ${item.assetCanonical} | exp=${item.expectedAmount ?? 'none'} obs=${item.observedAmount ?? 'unavailable'} diff=${item.difference ?? 'n/a'}`,
    );
  }

  if (report.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const w of report.warnings) {
      lines.push(`  ! ${w}`);
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}
