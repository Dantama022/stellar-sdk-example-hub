import { IncidentValidationError, appendTimeline } from './incident-model';
import { RemediationVerifier } from './remediation-verifier';
import { ClosureOutcome, Incident } from './types';

export interface CloseIncidentOptions {
  actorId: string;
  outcome: ClosureOutcome;
  rationale: string;
  acceptedRiskApprover?: string;
  explicitRiskAcceptanceConfirmed?: boolean;
  now: string;
}

export class IncidentLifecycleManager {
  constructor(private readonly verifier: RemediationVerifier) {}

  closeIncident(incident: Incident, options: CloseIncidentOptions): Incident {
    if (!options.actorId.trim() || !options.rationale.trim()) {
      throw new IncidentValidationError('Incident closure requires actorId and rationale');
    }

    // 1. Require investigation tasks to be completed or cancelled
    const openTasks = incident.tasks.filter(
      (t) => t.status !== 'completed' && t.status !== 'cancelled',
    );
    if (openTasks.length > 0) {
      throw new IncidentValidationError(
        `Cannot close incident "${incident.incidentId}": ${openTasks.length} investigation task(s) remain open (${openTasks.map((t) => t.taskId).join(', ')})`,
      );
    }

    // 2. Enforce mandatory remediation verification
    const verificationStatus = this.verifier.checkMandatoryVerifications(incident);
    if (options.outcome === 'resolved' && !verificationStatus.allPassed) {
      throw new IncidentValidationError(
        `Cannot resolve incident "${incident.incidentId}": mandatory remediation checks unresolved for [${verificationStatus.unresolvedMandatoryActionIds.join(', ')}]`,
      );
    }

    if (options.outcome === 'accepted_residual_risk') {
      if (!options.acceptedRiskApprover || !options.acceptedRiskApprover.trim()) {
        throw new IncidentValidationError(
          'Closing with accepted_residual_risk requires acceptedRiskApprover',
        );
      }
      if (!verificationStatus.allPassed && !options.explicitRiskAcceptanceConfirmed) {
        throw new IncidentValidationError(
          `Mandatory remediation checks unresolved for [${verificationStatus.unresolvedMandatoryActionIds.join(', ')}]; set explicitRiskAcceptanceConfirmed=true to close with accepted risk`,
        );
      }
    }

    const prevStatus = incident.status;
    const targetStatus =
      options.outcome === 'resolved' ? 'closed_resolved' : 'closed_accepted_risk';
    incident.status = targetStatus;
    incident.closure = {
      outcome: options.outcome,
      closedBy: options.actorId,
      closedAt: options.now,
      rationale: options.rationale,
      acceptedRiskApprover: options.acceptedRiskApprover,
    };

    appendTimeline(
      incident,
      options.actorId,
      'incident_closed',
      `Closed (${options.outcome}): ${options.rationale}`,
      options.now,
      prevStatus,
      targetStatus,
    );

    return incident;
  }

  reopenIncident(
    incident: Incident,
    actorId: string,
    actorRole: string,
    reason: string,
    now: string,
  ): Incident {
    const authorizedRoles = new Set([
      'compliance_lead',
      'security_officer',
      'incident_commander',
      'auditor',
    ]);
    if (!authorizedRoles.has(actorRole)) {
      throw new IncidentValidationError(
        `Role "${actorRole}" is not authorized to reopen incident "${incident.incidentId}"`,
      );
    }
    if (
      incident.status !== 'closed_resolved' &&
      incident.status !== 'closed_accepted_risk'
    ) {
      throw new IncidentValidationError(
        `Only closed incidents can be reopened (current status: ${incident.status})`,
      );
    }
    if (!reason.trim()) {
      throw new IncidentValidationError('Reopening an incident requires a non-empty reason');
    }

    const prevStatus = incident.status;
    incident.status = 'reopened';
    appendTimeline(
      incident,
      actorId,
      'incident_reopened',
      `Reopened by ${actorId} [${actorRole}]: ${reason}`,
      now,
      prevStatus,
      'reopened',
    );
    return incident;
  }
}
