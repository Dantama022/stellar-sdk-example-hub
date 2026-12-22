import { AnalyticsReport, DashboardSummary } from './types';

export interface GenerateReportOptions {
  includeSourceReferences?: boolean;
  maxReferencesPerMetric?: number;
}

/**
 * Generates a structured analytics report from a DashboardSummary, preserving
 * traceable evidence references for selected metrics.
 */
export function generateAnalyticsReport(
  summary: DashboardSummary,
  options: GenerateReportOptions = {},
): AnalyticsReport {
  const includeRefs = options.includeSourceReferences ?? true;
  const maxRefs = options.maxReferencesPerMetric ?? 25;

  const defById = new Map(summary.metricDefinitions.map((d) => [d.id, d]));

  const selectedEvidenceReferences = includeRefs
    ? summary.metricResults
        .filter((m) => m.sourceEvidenceIds.length > 0)
        .map((m) => ({
          metricId: m.definitionId,
          metricName: defById.get(m.definitionId)?.name ?? m.definitionId,
          sampleSize: m.sampleSize,
          evidenceIds: m.sourceEvidenceIds.slice(0, maxRefs),
          workflowIds: m.sourceWorkflowIds.slice(0, maxRefs),
        }))
    : [];

  return {
    schemaVersion: '1.0.0',
    summary,
    selectedEvidenceReferences,
  };
}

export function exportReportAsJson(report: AnalyticsReport): string {
  return JSON.stringify(report, null, 2);
}

function fmtValue(value: number | null, unit: string): string {
  if (value === null) return 'N/A';
  if (unit === 'percent') return `${value}%`;
  return `${value} ${unit}`;
}

export function formatReportAsTerminal(report: AnalyticsReport): string {
  const { summary } = report;
  const lines: string[] = [
    '====================================================================',
    '  STELLAR TRANSACTION WORKFLOW COMPLIANCE EVIDENCE ANALYTICS REPORT',
    '====================================================================',
    `Report ID:         ${summary.reportId}`,
    `Generated At:      ${summary.generatedAt}`,
    `Reporting Period:  ${summary.reportingPeriod.start} .. ${summary.reportingPeriod.end}${summary.reportingPeriod.label ? ` (${summary.reportingPeriod.label})` : ''}`,
    `Viewer Role:       ${summary.accessActivitySummary.actorRole} (${summary.accessActivitySummary.actorId})`,
    '',
    `[Notice] ${summary.applicationVsLedgerNotice}`,
    '',
    '--- Data Provenance ---',
    `  Input Records:             ${summary.dataProvenance.totalInputRecords}`,
    `  Duplicates Removed:        ${summary.dataProvenance.duplicateRecordsRemoved}`,
    `  Excluded by Filter:        ${summary.dataProvenance.excludedByFilterCount}`,
    `  Excluded by Access Policy: ${summary.dataProvenance.excludedByAccessCount}`,
    `  Authorized Analyzed:       ${summary.dataProvenance.authorizedRecordsAnalyzed}`,
    `  Total Workflows Evaluated: ${summary.totalWorkflowsEvaluated}`,
    '',
    '--- Policy Decision Distribution (Application-Level) ---',
    `  Approved:      ${summary.policyDecisionDistribution.approved}`,
    `  Rejected:      ${summary.policyDecisionDistribution.rejected}`,
    `  Manual Review: ${summary.policyDecisionDistribution.manual_review}`,
    `  Indeterminate: ${summary.policyDecisionDistribution.indeterminate}`,
    `  Unrecorded:    ${summary.policyDecisionDistribution.unrecorded}`,
    '',
    '--- Ledger Outcome Reference (Separate from Policy Approval) ---',
    `  Submitted Workflows:   ${summary.ledgerOutcomeReference.submittedCount}`,
    `  Confirmed Workflows:   ${summary.ledgerOutcomeReference.confirmedCount}`,
    `  Confirmation Rate:     ${fmtValue(summary.ledgerOutcomeReference.confirmationRate, 'percent')}`,
    `  Note: ${summary.ledgerOutcomeReference.note}`,
    '',
    '--- Evidence Integrity & Retention Summary ---',
    `  Valid:                ${summary.evidenceIntegritySummary.breakdown.valid}`,
    `  Invalid (Failed):     ${summary.evidenceIntegritySummary.breakdown.invalid}`,
    `  Incomplete:           ${summary.evidenceIntegritySummary.breakdown.incomplete}`,
    `  Unverifiable:         ${summary.evidenceIntegritySummary.breakdown.unverifiable}`,
    `  Missing Verification: ${summary.evidenceIntegritySummary.breakdown.missingVerification}`,
    `  Repeated Failures:    ${summary.evidenceIntegritySummary.repeatedFailures.length}`,
    `  Archived / Restored:  ${summary.retentionAndArchivalSummary.archivedCount} / ${summary.retentionAndArchivalSummary.restoredCount}`,
    `  Preservation Holds:   ${summary.retentionAndArchivalSummary.preservationHoldCount}`,
    '',
    '--- Access Activity Summary ---',
    `  Total Access Events:         ${summary.accessActivitySummary.totalAccessEvents}`,
    `  Unauthorized Attempts:       ${summary.accessActivitySummary.unauthorizedAttempts}`,
    `  Restricted Records Excluded: ${summary.accessActivitySummary.restrictedRecordsSuppressed}`,
  ];

  if (summary.evidenceCompletenessTrends.points.length > 0) {
    lines.push('', `--- Time-Series Trends (${summary.evidenceCompletenessTrends.interval}) ---`);
    for (const pt of summary.evidenceCompletenessTrends.points) {
      lines.push(
        `  ${pt.bucketKey}: workflows=${pt.workflowCount}, approval=${fmtValue(pt.approvalRate, 'percent')}, completeness=${fmtValue(pt.evidenceCompletenessRate, 'percent')}, state=${pt.dataCompleteness}`,
      );
    }
  }

  if (summary.evidenceCompletenessTrends.periodComparison) {
    const cmp = summary.evidenceCompletenessTrends.periodComparison;
    lines.push(
      '',
      '--- Period-over-Period Comparison ---',
      `  Attribution: ${cmp.changeAttribution} (current n=${cmp.currentSampleSize}, previous n=${cmp.previousSampleSize})`,
    );
    for (const d of cmp.deltas) {
      lines.push(
        `  ${d.metric}: current=${d.currentValue ?? 'N/A'}, previous=${d.previousValue ?? 'N/A'}, delta=${d.absoluteDelta ?? 'N/A'}${d.significant ? ' [SIGNIFICANT]' : ''}`,
      );
    }
  }

  if (summary.policyVersionComparisons.length > 0) {
    lines.push('', '--- Policy Version Comparisons ---');
    for (const cmp of summary.policyVersionComparisons) {
      lines.push(
        `  ${cmp.basePolicy.policy.policyId}@${cmp.basePolicy.policy.version} (n=${cmp.basePolicy.sampleSize}) -> ${cmp.targetPolicy.policy.policyId}@${cmp.targetPolicy.policy.version} (n=${cmp.targetPolicy.sampleSize})`,
        `    Approval Delta:     ${cmp.deltas.approvalRateDelta ?? 'N/A'} pp`,
        `    Rejection Delta:    ${cmp.deltas.rejectionRateDelta ?? 'N/A'} pp`,
        `    Completeness Delta: ${cmp.deltas.evidenceCompletenessDelta ?? 'N/A'} pp`,
        `    Comparable:         ${cmp.comparable ? 'yes' : 'no'}`,
      );
      for (const w of cmp.comparabilityWarnings) {
        lines.push(`    Warning: ${w}`);
      }
    }
  }

  lines.push('', '--- Metric Definitions & Results ---');
  const defMap = new Map(summary.metricDefinitions.map((d) => [d.id, d]));
  for (const res of summary.metricResults) {
    const def = defMap.get(res.definitionId);
    lines.push(
      `  [${res.scope}] ${def?.name ?? res.definitionId}: ${fmtValue(res.value, def?.unit ?? '')} (n=${res.sampleSize}${res.insufficientSample ? ', INSUFFICIENT SAMPLE' : ''})`,
    );
  }

  if (summary.unavailableOrIncompleteDatasets.length > 0) {
    lines.push('', '--- Unavailable or Incomplete Dataset Warnings ---');
    for (const w of summary.unavailableOrIncompleteDatasets) {
      lines.push(`  ! ${w}`);
    }
  }

  if (report.selectedEvidenceReferences.length > 0) {
    lines.push('', '--- Selected Underlying Evidence References ---');
    for (const ref of report.selectedEvidenceReferences.slice(0, 5)) {
      lines.push(
        `  ${ref.metricId} (n=${ref.sampleSize}): evidence=[${ref.evidenceIds.slice(0, 5).join(', ')}]`,
      );
    }
  }

  lines.push('====================================================================');
  return lines.join('\n');
}
