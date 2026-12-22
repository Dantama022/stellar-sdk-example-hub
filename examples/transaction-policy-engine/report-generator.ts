import { PolicyEvaluationReport } from './types';

export function formatReportAsJson(report: PolicyEvaluationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatReportAsConsole(report: PolicyEvaluationReport): string {
  const lines: string[] = [
    '=== Transaction Policy Evaluation Report ===',
    `Policy:      ${report.policyName} (v${report.policyVersion})`,
    `Evaluated:   ${report.evaluatedAt}`,
    `Network:     ${report.networkId ?? 'unknown'}`,
    `Source:      ${report.sourceAccount ?? 'unknown'}`,
    `Tx Hash:     ${report.transactionHash ?? 'unavailable'}`,
    `Fingerprint: ${report.envelopeFingerprint ?? 'unavailable'}`,
    `Decision:    ${report.decision.toUpperCase()}`,
    `Reason:      ${report.decisionReason}`,
    '',
    'Rule Results:',
  ];

  if (report.ruleResults.length === 0) {
    lines.push('  (none)');
  } else {
    for (const result of report.ruleResults) {
      lines.push(
        `  - [${result.status.toUpperCase()}] ${result.ruleId} (${result.ruleType}): ${result.reason}`,
      );
    }
  }

  if (report.errors.length > 0) {
    lines.push('', 'Errors:');
    for (const error of report.errors) {
      lines.push(`  ! ${error}`);
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}
