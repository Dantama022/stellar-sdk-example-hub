import { SimulationReport } from './types';

export function formatSimulationReportJson(report: SimulationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatSimulationReportMarkdown(report: SimulationReport): string {
  const lines: string[] = [
    `# Compliance Policy Simulation Report (${report.simulationId})`,
    '',
    `> **Disclaimer**: ${report.disclaimer}`,
    '',
    `- **Timestamp**: ${report.simulationTimestamp}`,
    `- **Baseline Policy**: ${report.baselineConfig.policyId} v${report.baselineConfig.version}`,
    `- **Proposed Policy**: ${report.proposedConfig.policyId} v${report.proposedConfig.version}`,
    `- **Input Fingerprint**: \`${report.reproducibility.inputFingerprint}\``,
    `- **Output Fingerprint**: \`${report.reproducibility.outputFingerprint}\``,
    '',
    '## Impact Metrics',
    `- Total Scenarios: ${report.impactMetrics.totalScenarios} (Historical: ${report.impactMetrics.historicalCount}, Synthetic: ${report.impactMetrics.syntheticCount})`,
    `- Affected: ${report.impactMetrics.affectedCount}, Unchanged: ${report.impactMetrics.unchangedCount}`,
    `- Newly Denied: ${report.impactMetrics.newlyDeniedCount}, Newly Permitted: ${report.impactMetrics.newlyPermittedCount}`,
    `- Approval Workload Delta: ${report.impactMetrics.approvalWorkloadDelta}`,
    '',
    '## Regression Findings',
  ];

  if (report.regressionFindings.length === 0) {
    lines.push('- None');
  } else {
    for (const f of report.regressionFindings) {
      lines.push(`- [${f.severity}] **${f.code}** (${f.scenarioId}): ${f.message}`);
    }
  }

  return lines.join('\n');
}
