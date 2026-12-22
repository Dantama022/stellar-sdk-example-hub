import { AlertDeduplicator, computeAlertFingerprint } from './alert-deduplicator';
import { AlertHistoryLog } from './alert-history';
import { sanitizeNotificationText, validateWorkflowEvent } from './alert-model';
import { AlertRuleRegistry } from './alert-rules';
import { classifySeverity } from './severity-classifier';
import {
  Alert,
  AlertRule,
  Clock,
  EvaluationBatchResult,
  WorkflowEvent,
} from './types';

function matchesCondition(rule: AlertRule, event: WorkflowEvent): boolean {
  const c = rule.condition;
  if (c.environments && c.environments.length > 0 && !c.environments.includes(event.environment)) {
    return false;
  }
  if (c.eventTypes && c.eventTypes.length > 0 && !c.eventTypes.includes(event.eventType)) {
    return false;
  }
  if (
    c.integrityStatuses &&
    c.integrityStatuses.length > 0 &&
    (!event.integrityStatus || !c.integrityStatuses.includes(event.integrityStatus as never))
  ) {
    return false;
  }
  if (c.requireEvidenceMissing && !event.evidenceMissing) {
    return false;
  }
  if (c.requireSubmissionFailure && !event.submissionFailed) {
    return false;
  }
  if (c.requireUnauthorizedAttempt && !event.unauthorizedAttempt) {
    return false;
  }
  if (c.requireRetentionViolation && !event.retentionViolation) {
    return false;
  }
  if (c.requireAccessViolation && !event.accessViolation) {
    return false;
  }
  if (c.requireUnusualApprovalPattern && !event.unusualApprovalPattern) {
    return false;
  }
  if (
    c.evaluationOutcomes &&
    c.evaluationOutcomes.length > 0 &&
    (!event.evaluationOutcome ||
      !c.evaluationOutcomes.includes(event.evaluationOutcome as never))
  ) {
    return false;
  }
  return true;
}

/**
 * Evaluates incoming workflow events against active rules, handling duplicate
 * event IDs idempotently and out-of-order timestamps safely.
 */
export class EventEvaluationEngine {
  private readonly processedEventIds = new Set<string>();
  private readonly thresholdBuffers = new Map<string, WorkflowEvent[]>();

  constructor(
    private readonly registry: AlertRuleRegistry,
    private readonly deduplicator: AlertDeduplicator,
    private readonly history: AlertHistoryLog,
    private readonly clock: Clock = () => new Date().toISOString(),
  ) {}

  evaluateEvent(event: WorkflowEvent): {
    ignoredDuplicate: boolean;
    createdAlerts: Alert[];
    deduplicatedAlerts: Alert[];
  } {
    validateWorkflowEvent(event);

    if (this.processedEventIds.has(event.eventId)) {
      return { ignoredDuplicate: true, createdAlerts: [], deduplicatedAlerts: [] };
    }
    this.processedEventIds.add(event.eventId);

    const createdAlerts: Alert[] = [];
    const deduplicatedAlerts: Alert[] = [];
    const activeRules = this.registry.getActiveRules();
    const now = this.clock();

    for (const rule of activeRules) {
      if (!matchesCondition(rule, event)) {
        continue;
      }

      const fingerprint = computeAlertFingerprint(rule, event);
      let triggerEventIds = [event.eventId];
      let triggerEvidenceRefs = [...event.evidenceRefs];

      if (rule.kind === 'threshold') {
        const bufferKey = `${rule.ruleId}::${fingerprint}`;
        const existingBuffer = this.thresholdBuffers.get(bufferKey) ?? [];
        existingBuffer.push(event);
        existingBuffer.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

        const windowMs = rule.evaluationWindowMs ?? 600_000;
        const latestMs = Date.parse(existingBuffer[existingBuffer.length - 1].timestamp);
        const bounded = existingBuffer.filter(
          (e) => latestMs - Date.parse(e.timestamp) <= windowMs,
        );
        this.thresholdBuffers.set(bufferKey, bounded);

        if (bounded.length < (rule.thresholdCount ?? 2)) {
          continue;
        }
        triggerEventIds = bounded.map((e) => e.eventId);
        triggerEvidenceRefs = Array.from(new Set(bounded.flatMap((e) => e.evidenceRefs)));
      }

      const existingAlert = this.deduplicator.findSuppressibleAlert(
        fingerprint,
        event.timestamp,
        rule.suppressionWindowMs,
      );

      if (existingAlert) {
        const merged = this.deduplicator.mergeOccurrence(existingAlert, event, this.history, now);
        deduplicatedAlerts.push(merged);
        continue;
      }

      const classification = classifySeverity(rule, event);
      const alertId = this.deduplicator.nextAlertId();
      const firstSeen =
        rule.kind === 'threshold'
          ? (this.thresholdBuffers.get(`${rule.ruleId}::${fingerprint}`)?.[0]?.timestamp ??
            event.timestamp)
          : event.timestamp;

      const alert: Alert = {
        alertId,
        ruleId: rule.ruleId,
        fingerprint,
        category: rule.category,
        severity: classification.severity,
        severityClassification: classification,
        status: 'open',
        title: sanitizeNotificationText(`${rule.name} [${event.environment}]`),
        description: sanitizeNotificationText(rule.description),
        environment: event.environment,
        workflowId: event.workflowId,
        policyId: event.policyId,
        triggeringEventId: event.eventId,
        triggeringEventIds: Array.from(new Set(triggerEventIds)),
        evidenceRefs: Array.from(new Set(triggerEvidenceRefs)),
        occurrenceCount: triggerEventIds.length,
        firstSeenAt: firstSeen,
        lastSeenAt: event.timestamp,
        createdAt: now,
        updatedAt: now,
        escalationLevel: 0,
        escalationPaused: false,
        escalationCancelled: false,
        escalationHistory: [],
        sourceNote: 'application_compliance_alert',
      };

      this.deduplicator.registerNewAlert(alert);
      this.history.append({
        alertId: alert.alertId,
        timestamp: now,
        actorId: 'system:evaluator',
        action: 'created',
        toStatus: 'open',
        details: `Created ${alert.severity} alert for rule "${rule.ruleId}" (event=${event.eventId})`,
      });
      createdAlerts.push(alert);
    }

    return { ignoredDuplicate: false, createdAlerts, deduplicatedAlerts };
  }

  evaluateBatch(events: WorkflowEvent[]): EvaluationBatchResult {
    let processedEvents = 0;
    let ignoredDuplicateEvents = 0;
    const createdAlerts: Alert[] = [];
    const deduplicatedAlerts: Alert[] = [];

    for (const event of events) {
      const res = this.evaluateEvent(event);
      if (res.ignoredDuplicate) {
        ignoredDuplicateEvents += 1;
      } else {
        processedEvents += 1;
        createdAlerts.push(...res.createdAlerts);
        deduplicatedAlerts.push(...res.deduplicatedAlerts);
      }
    }

    return {
      processedEvents,
      ignoredDuplicateEvents,
      createdAlerts,
      deduplicatedAlerts,
    };
  }
}
