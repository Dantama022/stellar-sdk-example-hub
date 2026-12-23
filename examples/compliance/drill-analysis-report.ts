/**
 * Deterministic JSON and readable terminal formatters for ISSUE-549 drill analysis,
 * remediation effectiveness, and regression detection reports.
 */
import {
  DRILL_ANALYSIS_DISCLAIMER,
  DrillAnalysisReport,
  DrillRegressionReport,
  DrillRemediationEffectivenessResult,
  DrillRemediationRecord,
  DrillSuiteAnalysis,
} from './drill-analysis-types';
import { summarizeRemediationBacklog } from './drill-remediation-tracker';

export interface BuildDrillAnalysisReportInput {
  reportId: string;
  generatedAt: string;
  suiteAnalysis: DrillSuiteAnalysis;
  remediations: readonly DrillRemediationRecord[];
  effectivenessResults: readonly DrillRemediationEffectivenessResult[];
  regressionReport?: DrillRegressionReport;
}

export function buildDrillAnalysisReport(
  input: BuildDrillAnalysisReportInput,
): DrillAnalysisReport {
  const sortedRemediations = [...input.remediations].sort((a, b) =>
    a.remediationId.localeCompare(b.remediationId),
  );
  const sortedEffectiveness = [...input.effectivenessResults].sort((a, b) =>
    a.remediationId.localeCompare(b.remediationId),
  );
  const backlogSummary = summarizeRemediationBacklog(sortedRemediations);

  const limitations = [...input.suiteAnalysis.limitations];
  if (backlogSummary.unresolvedCriticalCount > 0) {
    limitations.push(
      `${backlogSummary.unresolvedCriticalCount} critical drill remediation(s) remain unresolved.`,
    );
  }
  if (input.regressionReport?.hasCriticalRegression) {
    limitations.push(
      'Critical regression(s) detected; recovery readiness claims should be reviewed.',
    );
  }

  return {
    reportId: input.reportId,
    generatedAt: input.generatedAt,
    suiteAnalysis: input.suiteAnalysis,
    remediations: sortedRemediations,
    backlogSummary,
    effectivenessResults: sortedEffectiveness,
    regressionReport: input.regressionReport,
    limitations,
    disclaimer: DRILL_ANALYSIS_DISCLAIMER,
  };
}

export function formatDrillAnalysisReportJson(report: DrillAnalysisReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatDrillAnalysisReportText(report: DrillAnalysisReport): string {
  const s = report.suiteAnalysis;
  const b = report.backlogSummary;
  const lines: string[] = [
    `Drill Analysis Report: ${report.reportId}`,
    `Generated At: ${report.generatedAt}`,
    `Drills Analyzed: ${s.totalDrills} (passed=${s.passedCount}, warnings=${s.passedWithWarningsCount}, failed=${s.failedCount}, blocked=${s.blockedCount}, paused/aborted=${s.pausedOrAbortedCount})`,
    `Expectation Match Rate: ${Math.round(s.expectationMatchRate * 100)}% | Unexpected Findings: ${s.unexpectedFailureCount}`,
    `Measured RTO: avg=${s.averageMeasuredRtoSeconds ?? 'n/a'}s, max=${s.maxMeasuredRtoSeconds ?? 'n/a'}s`,
    `Remediation Backlog: total=${b.total}, open=${b.openCount}, in_progress=${b.inProgressCount}, implemented=${b.implementedCount}, verified=${b.verifiedCount}, reopened=${b.reopenedCount}, closed=${b.closedCount}, unresolved_critical=${b.unresolvedCriticalCount}`,
  ];

  if (s.actionableFindings.length > 0) {
    lines.push(`Actionable Findings (${s.actionableFindings.length}):`);
    for (const f of s.actionableFindings) {
      lines.push(`  - [${f.severity}] ${f.fingerprint} (${f.drillId}): ${f.message}`);
    }
  }

  if (report.effectivenessResults.length > 0) {
    lines.push(`Effectiveness Evaluations (${report.effectivenessResults.length}):`);
    for (const eff of report.effectivenessResults) {
      lines.push(
        `  - ${eff.remediationId}: ${eff.verdict} (effective=${eff.isEffective}, postRuns=${eff.eligiblePostDrillCount}, recurrence=${eff.recurrenceRate})`,
      );
    }
  }

  if (report.regressionReport) {
    const r = report.regressionReport;
    lines.push(
      `Regression Detection: ${r.alerts.length} alert(s), regressedScenarios=${r.regressedScenarioIds.join(', ') || 'none'}, critical=${r.hasCriticalRegression}`,
    );
    for (const alert of r.alerts) {
      lines.push(`  - [${alert.severity}] ${alert.regressionType} (${alert.scenarioId}): ${alert.message}`);
    }
  }

  if (report.limitations.length > 0) {
    lines.push('Limitations:');
    for (const lim of report.limitations) {
      lines.push(`  - ${lim}`);
    }
  }

  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}