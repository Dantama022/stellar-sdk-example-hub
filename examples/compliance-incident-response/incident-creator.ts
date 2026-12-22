import { classifyIncidentFromAlerts } from './incident-classifier';
import {
  IncidentValidationError,
  SAFEGUARD_NOTICE,
  appendTimeline,
  validateSourceAlert,
} from './incident-model';
import {
  Incident,
  IncidentCategory,
  IncidentPriority,
  IncidentSeverity,
  SourceAlertSummary,
} from './types';

export interface CreateFromAlertsOptions {
  title?: string;
  assignedTeam: string;
  owner: string;
  actorId: string;
  now: string;
}

export interface CreateManualIncidentInput {
  title: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  priority: IncidentPriority;
  rationale: string;
  assignedTeam: string;
  owner: string;
  actorId: string;
  now: string;
}

export class IncidentCreator {
  private readonly incidents = new Map<string, Incident>();
  private readonly alertToIncident = new Map<string, string>();
  private readonly fingerprintToOpenIncident = new Map<string, string>();
  private sequence = 0;

  private nextIncidentId(): string {
    this.sequence += 1;
    return `inc-${String(this.sequence).padStart(4, '0')}`;
  }

  /**
   * Creates an incident from related alerts, or links new alerts to an existing
   * open incident if an alert ID or fingerprint already maps to an active incident.
   */
  createOrLinkFromAlerts(
    alerts: SourceAlertSummary[],
    options: CreateFromAlertsOptions,
  ): { incident: Incident; createdNew: boolean } {
    if (alerts.length === 0) {
      throw new IncidentValidationError('createOrLinkFromAlerts requires at least one alert');
    }
    for (const a of alerts) {
      validateSourceAlert(a);
    }

    // Check for existing incident by alertId or active fingerprint
    let existingIncidentId: string | undefined;
    for (const a of alerts) {
      existingIncidentId =
        this.alertToIncident.get(a.alertId) ??
        this.fingerprintToOpenIncident.get(a.fingerprint);
      if (existingIncidentId) break;
    }

    if (existingIncidentId) {
      const existing = this.incidents.get(existingIncidentId);
      if (
        existing &&
        existing.status !== 'closed_resolved' &&
        existing.status !== 'closed_accepted_risk'
      ) {
        let linkedCount = 0;
        for (const a of alerts) {
          if (!existing.sourceAlertIds.includes(a.alertId)) {
            existing.sourceAlertIds.push(a.alertId);
            existing.sourceAlerts.push({ ...a });
            this.alertToIncident.set(a.alertId, existing.incidentId);
            linkedCount += 1;
          }
        }
        if (linkedCount > 0) {
          appendTimeline(
            existing,
            options.actorId,
            'alerts_linked',
            `Linked ${linkedCount} additional related alert(s) without creating duplicate incident`,
            options.now,
            existing.status,
            existing.status,
          );
        }
        return { incident: existing, createdNew: false };
      }
    }

    const classification = classifyIncidentFromAlerts(alerts);
    const incidentId = this.nextIncidentId();
    const incident: Incident = {
      incidentId,
      title: options.title ?? `Compliance Incident: ${alerts[0].summary}`,
      category: classification.category,
      severity: classification.severity,
      priority: classification.priority,
      classificationRationale: classification.rationale,
      status: 'open',
      assignedTeam: options.assignedTeam,
      owner: options.owner,
      sourceAlertIds: alerts.map((a) => a.alertId),
      sourceAlerts: alerts.map((a) => ({ ...a })),
      tasks: [],
      approvals: [],
      executions: [],
      verifications: [],
      timeline: [],
      createdAt: options.now,
      updatedAt: options.now,
      safeguardNotice: SAFEGUARD_NOTICE,
    };

    appendTimeline(
      incident,
      options.actorId,
      'incident_created',
      `Created from ${alerts.length} alert(s): [${incident.sourceAlertIds.join(', ')}]`,
      options.now,
      undefined,
      'open',
    );

    this.incidents.set(incidentId, incident);
    for (const a of alerts) {
      this.alertToIncident.set(a.alertId, incidentId);
      this.fingerprintToOpenIncident.set(a.fingerprint, incidentId);
    }

    return { incident, createdNew: true };
  }

  createManualIncident(input: CreateManualIncidentInput): Incident {
    if (!input.title.trim() || !input.rationale.trim()) {
      throw new IncidentValidationError('Manual incident requires title and rationale');
    }
    const incidentId = this.nextIncidentId();
    const incident: Incident = {
      incidentId,
      title: input.title,
      category: input.category,
      severity: input.severity,
      priority: input.priority,
      classificationRationale: input.rationale,
      status: 'open',
      assignedTeam: input.assignedTeam,
      owner: input.owner,
      sourceAlertIds: [],
      sourceAlerts: [],
      tasks: [],
      approvals: [],
      executions: [],
      verifications: [],
      timeline: [],
      createdAt: input.now,
      updatedAt: input.now,
      safeguardNotice: SAFEGUARD_NOTICE,
    };

    appendTimeline(
      incident,
      input.actorId,
      'incident_created_manual',
      `Manually created (${input.category}, ${input.severity}/${input.priority}): ${input.rationale}`,
      input.now,
      undefined,
      'open',
    );
    this.incidents.set(incidentId, incident);
    return incident;
  }

  getIncident(incidentId: string): Incident | undefined {
    return this.incidents.get(incidentId);
  }
}
