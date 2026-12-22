import { HistoricalConsistencyReport } from './types';

export function formatConsistencyReportJson(report: HistoricalConsistencyReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatConsistencyReportMarkdown(report: HistoricalConsistencyReport): string {
  const m = report.metrics;
  const lines = [
    `# Historical Decision Consistency Report (${report.reportId})`,
    '',
    `- **Generated At**: ${report.generatedAt}`,
    `- **Total Replayed**: ${m.totalReplayed}`,
    `- **Exact Matches**: ${m.exactMatches}`,
    `- **Explanation Differences**: ${m.explanationDifferences}`,
    `- **Outcome Mismatches**: ${m.outcomeMismatches}`,
    `- **Incomplete Replays**: ${m.incompleteReplays}`,
    `- **Unverifiable Decisions**: ${m.unverifiableDecisions}`,
    `- **Reproducibility Rate**: ${(m.reproducibilityRate * 100).toFixed(1)}%`,
    '',
    '## Replay Results',
  ];

  for (const r of report.results) {
    lines.push(`- **${r.decisionId}** [${r.status}]: ${r.reason}`);
  }

  return lines.join('\n');
}
