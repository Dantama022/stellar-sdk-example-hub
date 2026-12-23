/**
 * Deterministic JSON and readable terminal formatters for ISSUE-553 telemetry
 * ingestion and data-quality validation reports.
 */
import { TelemetryQualityReport } from './telemetry-types';

export function formatTelemetryReportJson(report: TelemetryQualityReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatTelemetryReportText(report: TelemetryQualityReport): string {
  const s = report.summary;
  const q = report.qualityScore;
  const lines: string[] = [
    `Telemetry Quality Report: ${report.reportId}`,
    `Batch: ${s.batchId} | Generated At: ${report.generatedAt}`,
    `Records: received=${s.totalReceived}, accepted=${s.acceptedCount} (clean=${s.cleanCount}, suspicious=${s.suspiciousCount}, incomplete=${s.incompleteCount}), rejected=${s.rejectedCount}`,
    `Duplicates: discarded=${s.duplicateCount} (exact=${s.exactDuplicateCount}, repeatedId=${s.repeatedEventIdCount}, conflicting=${s.conflictingDuplicateCount}, repeatedBatch=${s.repeatedBatchCount}), potential=${s.potentialDuplicateCount}`,
    `Missing Intervals: ${s.missingIntervalCount} | Transformations Applied: ${s.transformationCount}`,
    `Quality Score: ${q.overallScore}/100 [${q.rating.toUpperCase()}]` +
      (q.scoreCapped ? ` (raw=${q.rawWeightedScore}, CAPPED: ${q.capReason})` : ''),
    'Dimension Scores:',
  ];

  for (const dim of q.dimensions) {
    lines.push(
      `  - ${dim.dimension}: ${dim.score}/100 (weight=${dim.weight}, contrib=${dim.weightedContribution}, findings=${dim.findingCount})`,
    );
  }

  if (report.validationErrors.length > 0) {
    lines.push(`Validation Errors (${report.validationErrors.length}):`);
    for (const err of report.validationErrors) {
      lines.push(`  - [${err.severity}] ${err.code} (${err.recordId ?? 'batch'}): ${err.message}`);
    }
  }

  if (report.missingIntervals.length > 0) {
    lines.push(`Missing Measurement Intervals (${report.missingIntervals.length}):`);
    for (const gap of report.missingIntervals) {
      lines.push(
        `  - ${gap.serviceId}/${gap.metricName}: ${gap.previousTimestampUtc} -> ${gap.nextTimestampUtc} (${gap.gapSeconds}s gap, ~${gap.estimatedMissedSamples} missed)`,
      );
    }
  }

  if (report.recommendedActions.length > 0) {
    lines.push('Recommended Corrective Actions:');
    for (const action of report.recommendedActions) {
      lines.push(`  - ${action}`);
    }
  }

  lines.push(`Formula: ${q.formula}`);
  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}