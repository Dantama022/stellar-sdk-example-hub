/**
 * Deterministic JSON and readable text formatters for ISSUE-547 DR readiness reports.
 */
import {
  DisasterRecoveryReadinessReport,
  ReadinessComparison,
} from './dr-readiness-types';

export function formatReadinessReportJson(report: DisasterRecoveryReadinessReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatReadinessReportText(report: DisasterRecoveryReadinessReport): string {
  const lines: string[] = [
    `DR Readiness Report: ${report.reportId}`,
    `Evaluated At: ${report.evaluatedAt}`,
    `Policy: ${report.policyId}@v${report.policyVersion}`,
    `Overall Status: ${report.overallStatus.toUpperCase()}`,
    `Score: ${report.score.totalScore}/${report.score.maxScore}`,
    `  - Integrity:  ${report.score.integrityScore}/${report.score.integrityMax}`,
    `  - Coverage:   ${report.score.coverageScore}/${report.score.coverageMax}`,
    `  - Freshness:  ${report.score.freshnessScore}/${report.score.freshnessMax}`,
    `  - RPO/RTO:    ${report.score.rpoRtoScore}/${report.score.rpoRtoMax}`,
    `  - Redundancy: ${report.score.redundancyScore}/${report.score.redundancyMax}`,
    `Backups: ${report.verifiedBackupCount} verified / ${report.backupCount} total (${report.failedBackupCount} failed)`,
    `Coverage: ${report.coverage.dependencyCompleteDatasets}/${report.coverage.totalDatasets} dependency-complete`,
    `Freshness: ${report.freshness.overallStatus} (fresh=${report.freshness.freshCount}, warn=${report.freshness.approachingStaleCount}, stale=${report.freshness.staleCount}, unverified=${report.freshness.unverifiedCount}, missing=${report.freshness.missingCount})`,
    `RPO Status: ${report.rpoRto.rpoStatus} | RTO Status: ${report.rpoRto.rtoStatus}`,
    `Redundancy: copies=${report.redundancy.accessibleCopyCount}, domains=${report.redundancy.distinctFailureDomains.join(', ') || 'none'}, offSite=${report.redundancy.offSiteCopyCount}`,
  ];

  if (report.blockers.length > 0) {
    lines.push(`Blockers (${report.blockers.length}):`);
    for (const b of report.blockers) {
      lines.push(`  - [${b.severity}] ${b.code}: ${b.message}`);
    }
  }

  if (report.recommendations.length > 0) {
    lines.push(`Recommendations (${report.recommendations.length}):`);
    for (const rec of report.recommendations) {
      lines.push(`  - [${rec.priority}] ${rec.action}`);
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

export function formatReadinessComparisonText(comparison: ReadinessComparison): string {
  return [
    `DR Readiness Comparison: ${comparison.previousReportId} -> ${comparison.currentReportId}`,
    `Status: ${comparison.previousStatus} -> ${comparison.currentStatus}`,
    `Score Delta: ${comparison.scoreDelta >= 0 ? `+${comparison.scoreDelta}` : comparison.scoreDelta} (${comparison.trend})`,
    `New Blockers: ${comparison.newBlockerCodes.join(', ') || 'none'}`,
    `Resolved Blockers: ${comparison.resolvedBlockerCodes.join(', ') || 'none'}`,
  ].join('\n');
}