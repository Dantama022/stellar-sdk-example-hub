import { AnomalyReport } from './types';

export const ANOMALY_DISCLAIMER =
  'Statistical anomaly findings highlight deviations from historical activity and are NOT proof of fraud, malicious intent, or account compromise. Always review supporting transactions in context.';

export function formatAnomalyReportAsJson(report: AnomalyReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatAnomalyReportAsConsole(report: AnomalyReport): string {
  const lines: string[] = [
    '=== Account Behavior & Anomaly Detection Report ===',
    `Account:       ${report.accountId}`,
    `Network:       ${report.network}`,
    `Generated:     ${report.generatedAt}`,
    `Baseline:      ${report.baseline.sampleSize} tx(s) (sufficient: ${report.baseline.sufficientData})`,
    `Recent Window: ${report.recentFeatures.transactionCount} tx(s) (${report.recentFeatures.transactionsPerDay} tx/day)`,
    `Anomalies:     ${report.anomalies.length}`,
  ];

  for (const a of report.anomalies) {
    lines.push(
      `  - [${a.severity.toUpperCase()} | conf:${a.confidence}] ${a.title}: ${a.observedValue} vs ${a.baselineComparison}`,
    );
  }

  if (report.dataCompletenessWarnings.length > 0) {
    lines.push('', 'Data Completeness Warnings:');
    for (const w of report.dataCompletenessWarnings) {
      lines.push(`  ! ${w}`);
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}
