import { IncidentValidationError, appendTimeline } from './incident-model';
import {
  Incident,
  IncidentCategory,
  IncidentPriority,
  IncidentSeverity,
  SourceAlertSummary,
} from './types';

export interface ClassificationResult {
  category: IncidentCategory;
  severity: IncidentSeverity;
  priority: IncidentPriority;
  rationale: string;
}

const SEVERITY_RANK: Record<IncidentSeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

function mapAlertCategory(alertCategory: string): IncidentCategory {
  switch (alertCategory) {
    case 'unauthorized_transaction_attempt':
      return 'unauthorized_transaction_attempt';
    case 'evidence_integrity_failure':
    case 'missing_compliance_evidence':
      return 'evidence_integrity_failure';
    case 'access_control_violation':
      return 'access_control_violation';
    case 'transaction_submission_failure':
    case 'repeated_workflow_failure':
      return 'repeated_transaction_workflow_failure';
    case 'unusual_approval_pattern':
      return 'suspicious_account_activity';
    case 'policy_evaluation_failure':
    default:
      return 'policy_violation';
  }
}

function severityToPriority(severity: IncidentSeverity): IncidentPriority {
  switch (severity) {
    case 'critical':
      return 'P1';
    case 'high':
      return 'P2';
    case 'medium':
      return 'P3';
    case 'low':
      return 'P4';
  }
}

export function classifyIncidentFromAlerts(alerts: SourceAlertSummary[]): ClassificationResult {
  if (alerts.length === 0) {
    return {
      category: 'policy_violation',
      severity: 'medium',
      priority: 'P3',
      rationale: 'Default manual classification with no source alerts.',
    };
  }

  let highestSeverity: IncidentSeverity = alerts[0].severity;
  for (const a of alerts) {
    if (SEVERITY_RANK[a.severity] > SEVERITY_RANK[highestSeverity]) {
      highestSeverity = a.severity;
    }
  }

  const category = mapAlertCategory(alerts[0].category);
  const priority = severityToPriority(highestSeverity);

  return {
    category,
    severity: highestSeverity,
    priority,
    rationale: `Classified as ${category} (${highestSeverity}/${priority}) from ${alerts.length} source alert(s) [primary=${alerts[0].alertId}].`,
  };
}

export function changeIncidentPriority(
  incident: Incident,
  newPriority: IncidentPriority,
  actorId: string,
  actorRole: string,
  reason: string,
  now: string,
): Incident {
  const authorizedRoles = new Set(['compliance_lead', 'security_officer', 'incident_commander']);
  if (!authorizedRoles.has(actorRole)) {
    throw new IncidentValidationError(
      `Role "${actorRole}" is not authorized to change incident priority`,
    );
  }
  if (!reason.trim()) {
    throw new IncidentValidationError('Priority change requires a non-empty reason');
  }
  const prev = incident.priority;
  incident.priority = newPriority;
  appendTimeline(
    incident,
    actorId,
    'priority_changed',
    `Priority changed ${prev} -> ${newPriority}: ${reason}`,
    now,
    incident.status,
    incident.status,
  );
  return incident;
}
