import { Incident, IncidentReport } from './types';

export function generateIncidentReport(
  incident: Incident,
  generatedAt: string = new Date().toISOString(),
): IncidentReport {
  const completed = incident.tasks.filter((t) => t.status === 'completed').length;
  const cancelled = incident.tasks.filter((t) => t.status === 'cancelled').length;
  const open = incident.tasks.length - completed - cancelled;

  const verificationsPassed = incident.verifications.filter(
    (v) => v.outcome === 'successful',
  ).length;
  const verificationsFailed = incident.verifications.filter(
    (v) => v.outcome === 'failed',
  ).length;

  return {
    incidentId: incident.incidentId,
    generatedAt,
    title: incident.title,
    category: incident.category,
    severity: incident.severity,
    priority: incident.priority,
    status: incident.status,
    owner: incident.owner,
    assignedTeam: incident.assignedTeam,
    sourceAlertIds: [...incident.sourceAlertIds],
    tasksSummary: {
      total: incident.tasks.length,
      completed,
      cancelled,
      open,
    },
    evidenceCount: incident.correlatedEvidence?.items.length ?? 0,
    missingOrInaccessibleEvidenceCount:
      incident.correlatedEvidence?.missingOrInaccessibleIds.length ?? 0,
    remediationSummary: {
      plannedActions: incident.remediationPlan?.actions.length ?? 0,
      executions: incident.executions.length,
      verificationsPassed,
      verificationsFailed,
    },
    closure: incident.closure ? { ...incident.closure } : undefined,
    timeline: incident.timeline.map((t) => ({ ...t })),
    safeguardNotice: incident.safeguardNotice,
  };
}

export function formatIncidentReportAsTerminal(report: IncidentReport): string {
  const lines: string[] = [
    '====================================================================',
    '  COMPLIANCE INCIDENT RESPONSE & REMEDIATION REPORT',
    '====================================================================',
    `Incident ID:  ${report.incidentId}`,
    `Title:        ${report.title}`,
    `Category:     ${report.category} (${report.severity} / ${report.priority})`,
    `Status:       ${report.status}`,
    `Owner / Team: ${report.owner} / ${report.assignedTeam}`,
    `Source Alerts:${report.sourceAlertIds.join(', ') || 'none'}`,
    '',
    `[Safeguard] ${report.safeguardNotice}`,
    '',
    '--- Investigation & Evidence ---',
    `  Tasks:            total=${report.tasksSummary.total}, completed=${report.tasksSummary.completed}, open=${report.tasksSummary.open}`,
    `  Evidence Items:   ${report.evidenceCount} (missing/inaccessible=${report.missingOrInaccessibleEvidenceCount})`,
    '',
    '--- Remediation & Verification ---',
    `  Planned Actions:  ${report.remediationSummary.plannedActions}`,
    `  Executions:       ${report.remediationSummary.executions}`,
    `  Verifications:    passed=${report.remediationSummary.verificationsPassed}, failed=${report.remediationSummary.verificationsFailed}`,
  ];

  if (report.closure) {
    lines.push(
      '',
      '--- Closure ---',
      `  Outcome:   ${report.closure.outcome}`,
      `  Closed By: ${report.closure.closedBy} at ${report.closure.closedAt}`,
      `  Rationale: ${report.closure.rationale}`,
    );
  }

  lines.push('', '--- Complete Response Timeline ---');
  for (const entry of report.timeline) {
    lines.push(
      `  #${entry.sequence} [${entry.timestamp}] ${entry.action} by ${entry.actorId}: ${entry.details}`,
    );
  }
  lines.push('====================================================================');
  return lines.join('\n');
}
