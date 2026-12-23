import { REGRESSION_TEST_DISCLAIMER } from './test-runner';
import {
  PolicyTestRunReport,
  PolicyVersionComparisonReport,
  PolicyVersionDifference,
} from './types';

export function formatTestRunReportJson(report: PolicyTestRunReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatPolicyComparisonJson(report: PolicyVersionComparisonReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatTestRunReportConsole(report: PolicyTestRunReport): string {
  const lines: string[] = [
    '=== Transaction Policy Regression Test Report ===',
    `Policy:       ${report.policyId} v${report.policyVersion}`,
    `Generated:    ${report.generatedAt}`,
    'Deterministic offline execution: yes',
    'Transactions submitted to Stellar: 0',
    `Total:        ${report.summary.total}`,
    `Passed:       ${report.summary.passed}`,
    `Failed:       ${report.summary.failed}`,
    `Skipped:      ${report.summary.skipped}`,
    `Indeterminate:${report.summary.indeterminate}`,
    `Exit code:    ${report.exitCode}`,
    '',
  ];

  for (const result of report.results) {
    lines.push(
      `[${result.status.toUpperCase()}] ${result.testCaseId} (${result.category}) - ${result.description}`,
    );
    lines.push(
      `  decision: expected ${result.expectedDecision}, actual ${result.actualDecision ?? 'unavailable'}`,
    );
    if (result.mismatches.length > 0) {
      for (const mismatch of result.mismatches) {
        lines.push(`  mismatch: ${mismatch}`);
      }
    }
    if (result.indeterminateReason) {
      lines.push(`  indeterminate: ${result.indeterminateReason}`);
    }
    for (const ruleResult of result.ruleResults) {
      if (ruleResult.outcome !== 'allow' || ruleResult.status === 'fail') {
        lines.push(
          `  rule ${ruleResult.ruleId}: outcome=${ruleResult.outcome}, status=${ruleResult.status}, reason=${ruleResult.reason}`,
        );
      }
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}

function describeDifference(difference: PolicyVersionDifference): string[] {
  const lines: string[] = [
    `- ${difference.fixtureId}: ${difference.baselineDecision} -> ${difference.candidateDecision}`,
  ];

  const flags: string[] = [];
  if (difference.newlyRejected) flags.push('NEWLY REJECTED');
  if (difference.newlyApproved) flags.push('NEWLY APPROVED');
  if (difference.manualReviewChanged) flags.push('manual-review requirement changed');
  if (difference.explanationChanged) flags.push('explanation changed');
  if (flags.length > 0) {
    lines.push(`  flags: ${flags.join(', ')}`);
  }

  for (const change of difference.ruleChanges) {
    const details: string[] = [];
    if (change.outcomeChanged) {
      details.push(`outcome ${String(change.baselineOutcome)} -> ${String(change.candidateOutcome)}`);
    }
    if (change.statusChanged) {
      details.push(`status ${String(change.baselineStatus)} -> ${String(change.candidateStatus)}`);
    }
    if (change.reasonChanged) {
      details.push('reason changed');
    }
    lines.push(`  rule ${change.ruleId}: ${details.join(', ')}`);
    if (change.reasonChanged) {
      lines.push(`    baseline: ${change.baselineReason ?? '(missing)'}`);
      lines.push(`    candidate: ${change.candidateReason ?? '(missing)'}`);
    }
  }

  if (difference.acknowledged && difference.acknowledgement) {
    lines.push(
      `  acknowledged by ${difference.acknowledgement.acknowledgedBy}: ${difference.acknowledgement.reason}`,
    );
  } else if (difference.requiresAcknowledgment) {
    lines.push('  UNEXPECTED DECISION CHANGE: explicit acknowledgement is required');
  }

  return lines;
}

export function formatPolicyComparisonConsole(report: PolicyVersionComparisonReport): string {
  const lines: string[] = [
    '=== Policy Version Regression Comparison ===',
    `Policy:          ${report.policyId}`,
    `Baseline:        v${report.baselineVersion}`,
    `Candidate:       v${report.candidateVersion}`,
    `Evaluated at:    ${report.evaluatedAt}`,
    'Deterministic offline comparison: yes',
    'Transactions submitted to Stellar: 0',
    `Fixtures:        ${report.summary.totalFixtures}`,
    `Changed:         ${report.summary.changedFixtures}`,
    `Unexpected:      ${report.summary.unexpectedChanges}`,
    `Acknowledged:    ${report.summary.acknowledgedChanges}`,
    `Newly rejected:  ${report.summary.newlyRejected}`,
    `Newly approved:  ${report.summary.newlyApproved}`,
    `Requires ack:    ${report.requiresAcknowledgment ? 'yes' : 'no'}`,
    `Exit code:       ${report.exitCode}`,
    '',
  ];

  if (report.differences.length === 0) {
    lines.push('No policy evaluation differences detected.');
  } else {
    for (const difference of report.differences) {
      lines.push(...describeDifference(difference));
    }
  }

  lines.push('', `Disclaimer: ${REGRESSION_TEST_DISCLAIMER}`);
  return lines.join('\n');
}
