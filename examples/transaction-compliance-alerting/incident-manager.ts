import { AlertHistoryLog } from './alert-history';
import { AlertValidationError } from './alert-model';
import { Alert } from './types';

/**
 * Manages incident acknowledgment, responder assignment, resolution, and
 * reopening while preserving an immutable transition trail.
 */
export class IncidentManager {
  acknowledgeAlert(
    alert: Alert,
    actorId: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    if (!actorId.trim()) {
      throw new AlertValidationError('Acknowledgment requires non-empty actorId');
    }
    if (alert.status === 'resolved') {
      throw new AlertValidationError(`Cannot acknowledge resolved alert "${alert.alertId}"`);
    }
    const prevStatus = alert.status;
    alert.status = 'acknowledged';
    alert.acknowledgedBy = actorId;
    alert.acknowledgedAt = now;
    if (!alert.assignedResponder) {
      alert.assignedResponder = actorId;
    }
    alert.updatedAt = now;

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'acknowledged',
      fromStatus: prevStatus,
      toStatus: 'acknowledged',
      details: reason.trim() || 'Alert acknowledged by responder',
    });

    return alert;
  }

  assignAlert(
    alert: Alert,
    responderId: string,
    actorId: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    if (!responderId.trim() || !actorId.trim()) {
      throw new AlertValidationError('Assignment requires non-empty responderId and actorId');
    }
    const prevResponder = alert.assignedResponder ?? 'unassigned';
    alert.assignedResponder = responderId;
    alert.updatedAt = now;

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'assigned',
      fromStatus: alert.status,
      toStatus: alert.status,
      details: `Assigned responder ${prevResponder} -> ${responderId}: ${reason}`,
    });

    return alert;
  }

  resolveAlert(
    alert: Alert,
    actorId: string,
    explanation: string,
    resolutionEvidenceRefs: string[],
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    if (!actorId.trim()) {
      throw new AlertValidationError('Resolution requires non-empty actorId');
    }
    if (!explanation.trim()) {
      throw new AlertValidationError('Resolution requires a non-empty explanation');
    }
    const prevStatus = alert.status;
    alert.status = 'resolved';
    alert.resolution = {
      resolvedBy: actorId,
      resolvedAt: now,
      explanation,
      resolutionEvidenceRefs: [...resolutionEvidenceRefs],
    };
    alert.updatedAt = now;

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'resolved',
      fromStatus: prevStatus,
      toStatus: 'resolved',
      details: `Resolved: ${explanation} (refs=${resolutionEvidenceRefs.join(', ') || 'none'})`,
    });

    return alert;
  }

  reopenAlert(
    alert: Alert,
    actorId: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    if (alert.status !== 'resolved') {
      throw new AlertValidationError(
        `Only resolved alerts can be reopened (current status: ${alert.status})`,
      );
    }
    if (!actorId.trim() || !reason.trim()) {
      throw new AlertValidationError('Reopening an alert requires actorId and reason');
    }
    alert.status = 'reopened';
    alert.updatedAt = now;

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'reopened',
      fromStatus: 'resolved',
      toStatus: 'reopened',
      details: `Reopened: ${reason}`,
    });

    return alert;
  }
}
