import { createHash } from 'node:crypto';
import { AlertHistoryLog } from './alert-history';
import { AlertValidationError } from './alert-model';
import {
  Alert,
  AlertRule,
  GroupByField,
  WorkflowEvent,
} from './types';

const DEFAULT_GROUP_BY: GroupByField[] = ['workflowId', 'policyId', 'environment', 'category'];

/**
 * Computes a deterministic alert fingerprint for deduplication and grouping.
 */
export function computeAlertFingerprint(rule: AlertRule, event: WorkflowEvent): string {
  const fields = rule.groupByFields && rule.groupByFields.length > 0
    ? rule.groupByFields
    : DEFAULT_GROUP_BY;

  const parts: Record<string, string> = { ruleId: rule.ruleId };
  for (const field of fields) {
    switch (field) {
      case 'workflowId':
        parts.workflowId = event.workflowId;
        break;
      case 'policyId':
        parts.policyId = event.policyId;
        break;
      case 'environment':
        parts.environment = event.environment;
        break;
      case 'category':
        parts.category = rule.category;
        break;
    }
  }

  const canonical = JSON.stringify(
    Object.keys(parts)
      .sort()
      .reduce<Record<string, string>>((acc, k) => {
        acc[k] = parts[k];
        return acc;
      }, {}),
  );
  return createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

export class AlertDeduplicator {
  private readonly alertsById = new Map<string, Alert>();
  private readonly activeFingerprintIndex = new Map<string, string>();
  private alertSequence = 0;

  nextAlertId(): string {
    this.alertSequence += 1;
    return `alert-${String(this.alertSequence).padStart(4, '0')}`;
  }

  /**
   * Finds an existing non-resolved alert matching `fingerprint` within the
   * rule's suppression window (or operator-configured `suppressedUntil`).
   */
  findSuppressibleAlert(
    fingerprint: string,
    eventTimestamp: string,
    suppressionWindowMs: number,
  ): Alert | undefined {
    const existingId = this.activeFingerprintIndex.get(fingerprint);
    if (!existingId) return undefined;
    const alert = this.alertsById.get(existingId);
    if (!alert || alert.status === 'resolved') {
      return undefined;
    }

    const eventMs = Date.parse(eventTimestamp);
    if (alert.suppressedUntil && eventMs <= Date.parse(alert.suppressedUntil)) {
      return alert;
    }

    const lastSeenMs = Date.parse(alert.lastSeenAt);
    const firstSeenMs = Date.parse(alert.firstSeenAt);
    // Support out-of-order events as well as forward events within suppressionWindowMs
    const withinForwardWindow = eventMs >= lastSeenMs && eventMs - lastSeenMs <= suppressionWindowMs;
    const withinBackwardWindow = eventMs < lastSeenMs && eventMs >= firstSeenMs - suppressionWindowMs;
    if (withinForwardWindow || withinBackwardWindow) {
      return alert;
    }
    return undefined;
  }

  registerNewAlert(alert: Alert): void {
    this.alertsById.set(alert.alertId, alert);
    this.activeFingerprintIndex.set(alert.fingerprint, alert.alertId);
  }

  /**
   * Merges a duplicate/repeated event into an existing alert without creating
   * a duplicate alert, preserving occurrence counts, timestamps, and evidence.
   */
  mergeOccurrence(
    alert: Alert,
    event: WorkflowEvent,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    if (!alert.triggeringEventIds.includes(event.eventId)) {
      alert.triggeringEventIds.push(event.eventId);
    }
    for (const ref of event.evidenceRefs) {
      if (!alert.evidenceRefs.includes(ref)) {
        alert.evidenceRefs.push(ref);
      }
    }
    alert.occurrenceCount += 1;
    if (event.timestamp < alert.firstSeenAt) {
      alert.firstSeenAt = event.timestamp;
    }
    if (event.timestamp > alert.lastSeenAt) {
      alert.lastSeenAt = event.timestamp;
    }
    alert.updatedAt = now;

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId: 'system:deduplicator',
      action: 'deduplicated',
      fromStatus: alert.status,
      toStatus: alert.status,
      details: `Merged event "${event.eventId}" into alert (occurrences=${alert.occurrenceCount})`,
    });

    return alert;
  }

  /**
   * Suppresses an alert until `suppressedUntil` without erasing underlying event history.
   */
  suppressAlert(
    alertId: string,
    actorId: string,
    suppressedUntil: string,
    reason: string,
    history: AlertHistoryLog,
    now: string,
  ): Alert {
    const alert = this.alertsById.get(alertId);
    if (!alert) {
      throw new AlertValidationError(`Unknown alertId "${alertId}"`);
    }
    if (!Number.isFinite(Date.parse(suppressedUntil))) {
      throw new AlertValidationError(`Invalid suppressedUntil timestamp "${suppressedUntil}"`);
    }
    const prevStatus = alert.status;
    alert.status = 'suppressed';
    alert.suppressedUntil = suppressedUntil;
    alert.updatedAt = now;

    history.append({
      alertId: alert.alertId,
      timestamp: now,
      actorId,
      action: 'suppressed',
      fromStatus: prevStatus,
      toStatus: 'suppressed',
      details: `Suppressed until ${suppressedUntil}: ${reason}`,
    });

    return alert;
  }

  getAlert(alertId: string): Alert | undefined {
    return this.alertsById.get(alertId);
  }

  getAllAlerts(): Alert[] {
    return Array.from(this.alertsById.values());
  }
}
