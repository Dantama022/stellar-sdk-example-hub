import { VerificationReport } from './remediation-verification-types';

export function formatVerificationReportJson(report: VerificationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatVerificationReportTerminal(report: VerificationReport): string {
  const lines: string[] = [];
  lines.push('=== Remediation Verification Report ===');
  lines.push(`Report: ${report.reportId}`);
  lines.push(`Finding: ${report.finding.findingId} (${report.finding.severity})`);
  lines.push(`Corrective action: ${report.correctiveAction.actionId}`);
  lines.push(`Network: ${report.networkContext ?? 'n/a'}`);
  lines.push(`Timestamp: ${report.timestamp}`);
  lines.push(`Final status: ${report.finalStatus.toUpperCase()}`);
  lines.push('');
  lines.push('Checks:');
  for (const check of report.checks) {
    lines.push(`- [${check.status}] ${check.requirementId} (${check.checkType}): ${check.message}`);
  }
  lines.push('');
  lines.push(`Passed: ${report.passedChecks}  Failed: ${report.failedChecks}  Inconclusive: ${report.inconclusiveChecks}`);
  if (report.regressionTests.length > 0) {
    lines.push('');
    lines.push('Regression tests:');
    for (const test of report.regressionTests) {
      lines.push(`- [${test.status}] ${test.testId}: ${test.message}`);
    }
  }
  if (report.outstandingUncertainties.length > 0) {
    lines.push('');
    lines.push('Outstanding uncertainties:');
    for (const item of report.outstandingUncertainties) {
      lines.push(`- ${item}`);
    }
  }
  lines.push('');
  lines.push('Note: Automated verification is application-level evidence only; manual review may still be required.');
  return lines.join('\n');
}
