/**
 * Deterministic JSON and readable terminal formatters for ISSUE-548 recovery drills.
 */
import { DrillExecutionResult } from './drill-types';

export function formatDrillResultJson(result: DrillExecutionResult): string {
  return JSON.stringify(result, null, 2);
}

export function formatDrillResultText(result: DrillExecutionResult): string {
  const lines: string[] = [
    `Recovery Drill Report: ${result.drillId}`,
    `Scenario: ${result.scenarioId} (${result.scenarioTitle})`,
    `Mode: ${result.mode} | Backup: ${result.backupId}`,
    `Status: ${result.status.toUpperCase()} (expected: ${result.expectedOutcome}, matched: ${result.matchedExpectation})`,
    `Resumed From Checkpoint: ${result.resumedFromCheckpoint}`,
    `Duration: ${result.totalDurationSeconds}s | Cleanup Performed: ${result.cleanupPerformed}`,
    `Safety Evaluation: ${result.safetyEvaluation.safeToProceed ? 'SAFE' : 'BLOCKED'}`,
    'Steps:',
  ];

  for (const step of result.steps) {
    const tag = step.resumedFromCheckpoint ? ' [resumed]' : '';
    const err = step.errorCode ? ` (${step.errorCode})` : '';
    lines.push(`  ${step.order}. ${step.phase}: ${step.status}${err}${tag} — ${step.message}`);
  }

  if (result.measuredTiming) {
    lines.push(
      `Measured RTO: ${result.measuredTiming.totalRecoverySeconds}s ` +
        `(restore=${result.measuredTiming.restorationDurationSeconds}s, ` +
        `validate=${result.measuredTiming.validationDurationSeconds}s)`,
    );
  }

  if (result.readinessReport) {
    lines.push(
      `Post-Drill DR Readiness: ${result.readinessReport.overallStatus} ` +
        `(${result.readinessReport.score.totalScore}/${result.readinessReport.score.maxScore})`,
    );
  }

  if (result.issues.length > 0) {
    lines.push(`Issues (${result.issues.length}):`);
    for (const issue of result.issues) {
      lines.push(`  - [${issue.severity}] ${issue.code} @ ${issue.phase}: ${issue.message}`);
    }
  }

  if (result.limitations.length > 0) {
    lines.push('Limitations:');
    for (const lim of result.limitations) {
      lines.push(`  - ${lim}`);
    }
  }

  lines.push(`Note: ${result.disclaimer}`);
  return lines.join('\n');
}

export function formatDrillSuiteSummaryText(results: readonly DrillExecutionResult[]): string {
  const passedExpectations = results.filter((r) => r.matchedExpectation).length;
  const lines: string[] = [
    `Recovery Drill Suite Summary: ${passedExpectations}/${results.length} matched expected outcomes`,
  ];
  for (const r of results) {
    const marker = r.matchedExpectation ? 'OK' : 'MISMATCH';
    lines.push(
      `  - [${marker}] ${r.drillId} (${r.scenarioId}): status=${r.status}, expected=${r.expectedOutcome}`,
    );
  }
  return lines.join('\n');
}