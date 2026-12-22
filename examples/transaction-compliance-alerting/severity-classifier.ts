import { AlertHistoryLog } from './alert-history';
import { AlertValidationError } from './alert-model';
import {
  Alert,
  AlertRule,
  AlertSeverity,
  SeverityClassification,
  WorkflowEvent,
} from './types';

/**
 * Classifies alert severity based on rule configuration and event context.
 * Intentionally avoids classifying routine policy rejections as security
 * incidents unless explicit security indicators (unauthorized/access) are present.
 */
export function classifySeverity(
  rule: AlertRule,
  event: WorkflowEvent,
): SeverityClassification {
  if (event.unauthorizedAttempt || event.accessViolation) {
    const severity: AlertSeverity =
      rule.defaultSeverity === 'critical' ? 'critical' : 'high';
    return {
      severity,
      reason: `Security-relevant signal detected (${event.unauthorizedAttempt ? 'unauthorizedAttempt' : 'accessViolation'}) under rule "${rule.ruleId}".`,
      overridden: false,
    };
  }

  if (
    event.evaluationOutcome === 'rejected' &&
    rule.category === 'policy_evaluation_failure'
  ) {
    return {
      severity: rule.defaultSeverity === 'informational' ? 'informational' : 'low',
      reason:
        'Routine policy rejection without security violation flags; classified as low/informational rather than a security incident.',
      overridden: false,
    };
  }

  if (event.integrityStatus === 'invalid') {
    const severity: AlertSeverity =
      rule.defaultSeverity === 'critical' ? 'critical' : 'high';
    return {
      severity,
      reason: `Evidence integrity verification failed for workflow "${event.workflowId}".`,
      overridden: false,
    };
  }

  return {
    severity: rule.defaultSeverity,
    reason: `Assigned default rule severity "${rule.defaultSeverity}" for category "${rule.category}".`,
    overridden: false,
  };
}

/**
 * Overrides an alert's severity with a required reason and records an immutable
 * audit entry in AlertHistoryLog.
 */
export function overrideAlertSeverity(
  alert: Alert,
  newSeverity: AlertSeverity,
  actorId: string,
  reason: string,
  history: AlertHistoryLog,
  now: string,
): Alert {
  if (!actorId.trim() || !reason.trim()) {
    throw new AlertValidationError('Severity override requires non-empty actorId and reason');
  }
  const prevSeverity = alert.severity;
  alert.severity = newSeverity;
  alert.severityClassification = {
    severity: newSeverity,
    reason,
    overridden: true,
    overriddenBy: actorId,
    overriddenAt: now,
  };
  alert.updatedAt = now;

  history.append({
    alertId: alert.alertId,
    timestamp: now,
    actorId,
    action: 'severity_overridden',
    fromStatus: alert.status,
    toStatus: alert.status,
    details: `Severity overridden from ${prevSeverity} to ${newSeverity}: ${reason}`,
  });

  return alert;
}
