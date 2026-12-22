import {
  Alert,
  AlertId,
  EscalationPolicy,
  WorkflowEvent,
} from './types';

export class AlertValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AlertValidationError';
  }
}

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const STELLAR_SECRET_SEED_PATTERN = /\bS[A-Z2-7]{55}\b/g;

export function validateAlertId(alertId: AlertId): void {
  if (typeof alertId !== 'string' || !ID_PATTERN.test(alertId)) {
    throw new AlertValidationError(`Invalid alertId "${String(alertId)}"`);
  }
}

/**
 * Validates an incoming WorkflowEvent as untrusted input before evaluation.
 */
export function validateWorkflowEvent(event: WorkflowEvent): void {
  if (!event || typeof event !== 'object') {
    throw new AlertValidationError('WorkflowEvent must be an object');
  }
  if (!event.eventId || !ID_PATTERN.test(event.eventId)) {
    throw new AlertValidationError(`Invalid eventId "${String(event.eventId)}"`);
  }
  if (!event.workflowId || !event.workflowId.trim()) {
    throw new AlertValidationError(`WorkflowEvent "${event.eventId}" requires workflowId`);
  }
  if (!event.policyId || !event.policyId.trim()) {
    throw new AlertValidationError(`WorkflowEvent "${event.eventId}" requires policyId`);
  }
  if (!event.environment || !event.environment.trim()) {
    throw new AlertValidationError(`WorkflowEvent "${event.eventId}" requires environment`);
  }
  if (!event.eventType || !event.eventType.trim()) {
    throw new AlertValidationError(`WorkflowEvent "${event.eventId}" requires eventType`);
  }
  if (!Number.isFinite(Date.parse(event.timestamp))) {
    throw new AlertValidationError(
      `WorkflowEvent "${event.eventId}" has invalid ISO timestamp "${event.timestamp}"`,
    );
  }
  if (!Array.isArray(event.evidenceRefs)) {
    throw new AlertValidationError(`WorkflowEvent "${event.eventId}" requires evidenceRefs array`);
  }
}

export function validateEscalationPolicy(policy: EscalationPolicy): void {
  if (!policy.policyId.trim() || !policy.name.trim()) {
    throw new AlertValidationError('EscalationPolicy requires non-empty policyId and name');
  }
  if (!Array.isArray(policy.stages) || policy.stages.length === 0) {
    throw new AlertValidationError(`EscalationPolicy "${policy.policyId}" requires >= 1 stage`);
  }
  let prevLevel = 0;
  let prevDelay = -1;
  for (const stage of policy.stages) {
    if (!Number.isInteger(stage.level) || stage.level <= prevLevel) {
      throw new AlertValidationError(
        `EscalationPolicy "${policy.policyId}" stage levels must be strictly increasing integers`,
      );
    }
    if (stage.delayMs < 0 || stage.delayMs < prevDelay) {
      throw new AlertValidationError(
        `EscalationPolicy "${policy.policyId}" stage delays must be non-negative and non-decreasing`,
      );
    }
    if (!stage.targets.length || !stage.channels.length) {
      throw new AlertValidationError(
        `EscalationPolicy "${policy.policyId}" stage ${stage.level} requires targets and channels`,
      );
    }
    prevLevel = stage.level;
    prevDelay = stage.delayMs;
  }
}

export function validateAlert(alert: Alert): void {
  validateAlertId(alert.alertId);
  if (!alert.ruleId.trim() || !alert.fingerprint.trim()) {
    throw new AlertValidationError(`Alert "${alert.alertId}" requires ruleId and fingerprint`);
  }
  if (alert.occurrenceCount < 1 || !Number.isInteger(alert.occurrenceCount)) {
    throw new AlertValidationError(
      `Alert "${alert.alertId}" occurrenceCount must be a positive integer`,
    );
  }
}

export function sanitizeNotificationText(text: string): string {
  return text.replace(STELLAR_SECRET_SEED_PATTERN, '[REDACTED_SECRET]');
}
