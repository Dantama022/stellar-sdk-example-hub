import {
  DriftComplianceReport,
  DriftFinding,
  RemediationRecommendation,
  DriftSeverity,
  DriftStatus,
  DriftAuditEventType,
  DriftStatus,
} from './types';
import { severityDisplayName, statusDisplayName, findingAge, remediationStatusLabel, recommendationActionLabel } from './severity-classifier';
import { createDriftAuditLog } from './audit-log';

export function formatDriftFindingConsole(finding: DriftFinding): string {
  const age = findingAge(finding);
  const severityName = severityDisplayName(finding.severity);
  const statusName = statusDisplayName(finding.status);

  const lines: string[] = [
    `=== Drift Finding: ${finding.findingId} ===`,
    `Policy:       ${finding.policyId}`,
    `Environment:  ${finding.environment}`,
    `Instance:     ${finding.instanceId}`,
    `Severity:     ${severityName} ${finding.severity}`,
    `Status:       ${statusName}`,
    `Drift Type:   ${finding.driftType}`,
    `Baseline:     v${finding.baselineVersion} (${finding.baselineFingerprint.substring(0, 16)}...)`,
    `Observed:     v${finding.observedVersion} (${finding.observedFingerprint.substring(0, 16)}...)`,
    `Detected:     ${finding.detectedAt}`,
    ...(finding.resolvedAt ? [`Resolved:     ${finding.resolvedAt}`] : []),
    `Age:          ${age}`,
    `Description:  ${finding.description}`,
    `Evidence:`,
  ];

  for (const [key, value] of Object.entries(finding.evidence)) {
    lines.push(`  ${String(key)}: ${String(value)}`);
  }

  lines.push('', `Operator Authorization: ${finding.requiresOperatorAuthorization ? 'required' : 'not required'}`);
  if (finding.operatorAuthorizationId) {
    lines.push(`  Authorized by: ${finding.operatorAuthorizationId}`);
  }

  return lines.join('\n');
}

export function formatRemediationRecommendationConsole(
  rec: RemediationRecommendation,
): string {
  const lines: string[] = [
    `=== Remediation Recommendation: ${rec.recommendationId} ===`,
    `Finding ID:    ${rec.findingId}`,
    `Action:        ${recommendationActionLabel(rec.action)}`,
    `Description:   ${rec.description}`,
    `Authorization: ${rec.requiresOperatorAuthorization ? 'required' : 'not required'}`,
    ...(rec.authorizedBy ? [`Authorized by: ${rec.authorizedBy}`, `Authorized at: ${rec.authorizedAt}`] : []),
    ...(rec.executedAt ? [`Executed at: ${rec.executedAt}`] : []),
    `Status:        ${remediationStatusLabel(rec.status)}`,
    `Created at:    ${rec.createdAt}`,
  ];

  return lines.join('\n');
}

export function formatComplianceReportConsole(
  report: DriftComplianceReport,
): string {
  const lines: string[] = [
    '=== Drift Compliance Report ===',
    `Report ID:     ${report.reportId}`,
    `Generated:     ${report.generatedAt}`,
    `Environment:   ${report.environment}`,
    '',
    `Summary:`,
    `  Total Instances:        ${report.totalInstances}`,
    `  Compliant Instances:    ${report.compliantInstances}`,
    `  Drift Detected:         ${report.driftDetectedInstances}`,
    `  Unknown Instances:      ${report.unknownInstances}`,
    `  Compliance Rate:        ${report.summary.complianceRate.toFixed(2)}`,
    `  Critical Findings:      ${report.summary.criticalFindings}`,
    `  Resolved Findings:      ${report.summary.resolvedFindings}`,
    `  Pending Remediations:   ${report.summary.pendingRemediations}`,
    '',
    `By Severity:`,
  ];

  for (const [severity, count] of Object.entries(report.bySeverity)) {
    lines.push(`  ${severityDisplayName(severity as DriftSeverity)}: ${count}`);
  }

  lines.push('', `By Drift Type:`);
  for (const [driftType, count] of Object.entries(report.byDriftType)) {
    lines.push(`  ${driftType}: ${count}`);
  }

  lines.push('', `Findings (${report.findings.length}):`);
  for (const finding of report.findings) {
    lines.push(`  - ${formatDriftFindingConsole(finding).split('\n')[0]}`);
  }

  lines.push('', `Recommendations (${report.recommendations.length}):`);
  for (const rec of report.recommendations) {
    lines.push(`  - ${formatRemediationRecommendationConsole(rec).split('\n')[0]}`);
  }

  lines.push('', `Disclaimer: Policy drift monitoring is application-level configuration monitoring only. Detecting drift does not prove a transaction was executed or authorized on the Stellar ledger.`);

  return lines.join('\n');
}

export function createReportGenerator(): {
  formatDriftFindingConsole: (finding: DriftFinding) => string;
  formatRemediationRecommendationConsole: (rec: RemediationRecommendation) => string;
  formatComplianceReportConsole: (report: DriftComplianceReport) => string;
} {
  return {
    formatDriftFindingConsole,
    formatRemediationRecommendationConsole,
    formatComplianceReportConsole,
  };
}
