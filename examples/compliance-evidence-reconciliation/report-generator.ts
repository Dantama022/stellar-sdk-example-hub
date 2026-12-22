import {
  ConsistencyFinding,
  ReconciliationExecution,
  ReconciliationReport,
} from './types';

export function generateReport(execution: ReconciliationExecution): ReconciliationReport {
  const inconsistentRecords = Array.from(
    new Set(
      execution.findings
        .filter((f) => f.classification === 'inconsistent')
        .flatMap((f) => f.affectedEvidenceIds),
    ),
  ).sort();
  const resolvedConflicts = execution.conflicts.filter((c) => c.status === 'resolved');
  const unresolvedConflicts = execution.conflicts.filter((c) => c.status === 'open');

  const recommendedActions = Array.from(
    new Set([
      ...execution.recommendedActions,
      ...unresolvedConflicts.flatMap((c) => c.recommendedActions),
      ...execution.findings
        .filter((f) => f.classification === 'inconsistent' || f.classification === 'stale')
        .flatMap((f: ConsistencyFinding) => f.recommendedActions),
    ]),
  );

  return {
    executionId: execution.executionId,
    previousExecutionId: execution.previousExecutionId,
    executedAt: execution.executedAt,
    asOf: execution.asOf,
    ruleVersion: execution.ruleVersion,
    sourcesEvaluated: execution.sourceInventory.filter((s) => s.status === 'available'),
    sourcesUnavailable: execution.sourceInventory.filter((s) => s.status === 'unavailable'),
    evidenceRecordsProcessed: execution.evidenceRecords.length,
    successfulMatches: execution.matches.groups.filter((g) => !g.ambiguous).length,
    duplicateRecords: execution.matches.duplicates,
    findings: execution.findings,
    inconsistentRecords,
    staleRecords: [...execution.freshness.staleEvidenceIds],
    ambiguousMatches: [...execution.matches.ambiguousMatchIds],
    unresolvedConflicts,
    resolvedConflicts,
    recommendedActions,
    applicationOnlyDisclaimer: execution.applicationOnlyDisclaimer,
  };
}

export function formatReportAsJson(report: ReconciliationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatReportAsMarkdown(report: ReconciliationReport): string {
  const lines: string[] = [
    '# Stellar Compliance Evidence Cross-Source Reconciliation Report',
    '',
    `- Execution ID: \`${report.executionId}\``,
    `- Executed At: ${report.executedAt}`,
    `- As Of: ${report.asOf}`,
    `- Rule Version: ${report.ruleVersion}`,
    `- Evidence Records Processed: ${report.evidenceRecordsProcessed}`,
    `- Successful Matches: ${report.successfulMatches}`,
    `- Duplicate Records: ${report.duplicateRecords.length}`,
    `- Ambiguous Matches: ${report.ambiguousMatches.length}`,
    `- Inconsistent Records: ${report.inconsistentRecords.length}`,
    `- Stale Records: ${report.staleRecords.length}`,
    `- Unresolved Conflicts: ${report.unresolvedConflicts.length}`,
    `- Resolved Conflicts: ${report.resolvedConflicts.length}`,
  ];
  if (report.previousExecutionId) {
    lines.splice(3, 0, `- Previous Execution ID: \`${report.previousExecutionId}\``);
  }
  lines.push(
    '',
    '## Sources Evaluated',
    '',
    ...report.sourcesEvaluated.map(
      (s) => `- ${s.sourceId} (${s.sourceKind}): ${s.recordCount} record(s)`,
    ),
    '',
    '## Sources Unavailable',
    '',
    ...(report.sourcesUnavailable.length > 0
      ? report.sourcesUnavailable.map((s) => `- ${s.sourceId}: ${s.error ?? 'unavailable'}`)
      : ['- None']),
    '',
    '## Findings',
    '',
    '| Finding | Rule | Match | Classification | Field | Explanation |',
    '| --- | --- | --- | --- | --- | --- |',
    ...report.findings.map(
      (f) =>
        `| ${f.findingId} | ${f.ruleId} | ${f.matchId} | ${f.classification} | ${f.field} | ${f.explanation.replace(/\|/g, '\\|')} |`,
    ),
    '',
    '## Duplicates',
    '',
    ...(report.duplicateRecords.length > 0
      ? report.duplicateRecords.map(
          (d) =>
            `- ${d.duplicateEvidenceId} duplicates ${d.originalEvidenceId} (${d.scope}): ${d.reason}`,
        )
      : ['- None']),
    '',
    '## Stale Evidence',
    '',
    ...(report.staleRecords.length > 0
      ? report.staleRecords.map((id) => `- ${id}`)
      : ['- None']),
    '',
    '## Ambiguous Matches',
    '',
    ...(report.ambiguousMatches.length > 0
      ? report.ambiguousMatches.map((id) => `- ${id}`)
      : ['- None']),
    '',
    '## Conflicts',
    '',
    ...(report.unresolvedConflicts.length > 0
      ? report.unresolvedConflicts.map(
          (c) =>
            `- **UNRESOLVED** ${c.conflictId} (${c.ruleId}, ${c.field}): ${c.explanation}; affected: ${c.affectedEvidenceIds.join(', ')}`,
        )
      : ['- No unresolved conflicts']),
    ...report.resolvedConflicts.map(
      (c) =>
        `- **RESOLVED** ${c.conflictId} (${c.ruleId}, ${c.field}): ${c.explanation}; decision: ${c.resolutionHistory[c.resolutionHistory.length - 1]?.reason}`,
    ),
    '',
    '## Recommended Next Actions',
    '',
    ...report.recommendedActions.map((action, index) => `${index + 1}. ${action}`),
    '',
    `> ${report.applicationOnlyDisclaimer}`,
    '',
  );
  return lines.join('\n');
}
