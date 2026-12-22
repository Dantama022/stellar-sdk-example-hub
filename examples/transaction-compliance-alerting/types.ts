/**
 * Types for the Stellar Transaction Workflow Compliance Alerting and Incident
 * Escalation Engine (ISSUE-501).
 *
 * Alerts are application-level compliance notifications derived from workflow
 * events and evidence records. They are distinct from Stellar network protocol
 * notifications and do not sign or submit transactions.
 */

export type AlertId = string;
export type AlertRuleId = string;
export type EventId = string;

export type Clock = () => string;

export type AlertCategory =
  | 'policy_evaluation_failure'
  | 'unauthorized_transaction_attempt'
  | 'evidence_integrity_failure'
  | 'missing_compliance_evidence'
  | 'transaction_submission_failure'
  | 'repeated_workflow_failure'
  | 'unusual_approval_pattern'
  | 'evidence_retention_violation'
  | 'access_control_violation';

export type AlertSeverity = 'informational' | 'low' | 'medium' | 'high' | 'critical';

export type AlertStatus =
  | 'open'
  | 'acknowledged'
  | 'suppressed'
  | 'escalated'
  | 'resolved'
  | 'reopened';

export type IntegrityStatus =
  | 'valid'
  | 'invalid'
  | 'incomplete'
  | 'unverifiable'
  | 'missing_verification';

export type EvaluationOutcome = 'approved' | 'rejected' | 'manual_review' | 'indeterminate';

export interface WorkflowEvent {
  eventId: EventId;
  workflowId: string;
  workflowType: string;
  environment: string;
  policyId: string;
  policyVersion: string;
  eventType: string;
  /** ISO-8601 UTC timestamp. */
  timestamp: string;
  integrityStatus?: IntegrityStatus;
  evidenceMissing?: boolean;
  evaluationOutcome?: EvaluationOutcome;
  submissionFailed?: boolean;
  unauthorizedAttempt?: boolean;
  retentionViolation?: boolean;
  accessViolation?: boolean;
  unusualApprovalPattern?: boolean;
  evidenceRefs: string[];
  metadata?: Record<string, string | number | boolean | null>;
  /** Sensitive payload that must never appear in notification payloads. */
  restrictedPayload?: Record<string, unknown>;
}

export type RuleTriggerKind = 'event_match' | 'threshold';

export type GroupByField = 'workflowId' | 'policyId' | 'environment' | 'category';

export interface RuleCondition {
  eventTypes?: string[];
  integrityStatuses?: Array<'invalid' | 'incomplete' | 'unverifiable' | 'missing_verification'>;
  requireEvidenceMissing?: boolean;
  requireSubmissionFailure?: boolean;
  requireUnauthorizedAttempt?: boolean;
  requireRetentionViolation?: boolean;
  requireAccessViolation?: boolean;
  requireUnusualApprovalPattern?: boolean;
  evaluationOutcomes?: Array<'rejected' | 'manual_review' | 'indeterminate'>;
  environments?: string[];
}

export interface AlertRule {
  ruleId: AlertRuleId;
  name: string;
  description: string;
  category: AlertCategory;
  kind: RuleTriggerKind;
  enabled: boolean;
  defaultSeverity: AlertSeverity;
  condition: RuleCondition;
  /** Required >= 2 for threshold rules; omit or 1 for event_match rules. */
  thresholdCount?: number;
  /** Evaluation window in milliseconds for threshold rules. */
  evaluationWindowMs?: number;
  /** Suppression window in milliseconds for duplicate alert fingerprints. */
  suppressionWindowMs: number;
  escalationPolicyId?: string;
  groupByFields?: GroupByField[];
}

export interface SeverityClassification {
  severity: AlertSeverity;
  reason: string;
  overridden: boolean;
  overriddenBy?: string;
  overriddenAt?: string;
}

export type NotificationChannel = 'console' | 'email' | 'webhook';

export interface EscalationStage {
  level: number;
  /** Delay in milliseconds from alert creation before this stage triggers. */
  delayMs: number;
  targets: string[];
  channels: NotificationChannel[];
}

export interface EscalationPolicy {
  policyId: string;
  name: string;
  stages: EscalationStage[];
  escalateSeverities: AlertSeverity[];
}

export interface EscalationRecord {
  level: number;
  escalatedAt: string;
  targets: string[];
  channels: NotificationChannel[];
  reason: string;
  manual: boolean;
}

export type NotificationDeliveryStatus =
  | 'pending'
  | 'delivered'
  | 'failed'
  | 'retrying'
  | 'exhausted';

export interface NotificationPayload {
  notificationId: string;
  alertId: AlertId;
  ruleId: AlertRuleId;
  category: AlertCategory;
  severity: AlertSeverity;
  title: string;
  summary: string;
  environment: string;
  workflowId: string;
  evidenceRefs: string[];
  authorizedRetrievalHint: string;
  createdAt: string;
  sourceNote: 'application_compliance_alert';
}

export interface NotificationAttempt {
  attemptNumber: number;
  channel: NotificationChannel;
  target: string;
  timestamp: string;
  success: boolean;
  error?: string;
}

export interface NotificationRecord {
  notificationId: string;
  alertId: AlertId;
  channel: NotificationChannel;
  target: string;
  status: NotificationDeliveryStatus;
  attempts: NotificationAttempt[];
  maxRetries: number;
  lastAttemptAt: string;
  payload: NotificationPayload;
}

export interface ResolutionDetails {
  resolvedBy: string;
  resolvedAt: string;
  explanation: string;
  resolutionEvidenceRefs: string[];
}

export type AlertHistoryAction =
  | 'created'
  | 'deduplicated'
  | 'suppressed'
  | 'severity_overridden'
  | 'acknowledged'
  | 'assigned'
  | 'escalated'
  | 'escalation_paused'
  | 'escalation_cancelled'
  | 'resolved'
  | 'reopened'
  | 'notification_attempted';

export interface AlertHistoryEntry {
  sequence: number;
  alertId: AlertId;
  timestamp: string;
  actorId: string;
  action: AlertHistoryAction;
  fromStatus?: AlertStatus;
  toStatus?: AlertStatus;
  details: string;
  prevHash: string;
  hash: string;
}

export interface Alert {
  alertId: AlertId;
  ruleId: AlertRuleId;
  fingerprint: string;
  category: AlertCategory;
  severity: AlertSeverity;
  severityClassification: SeverityClassification;
  status: AlertStatus;
  title: string;
  description: string;
  environment: string;
  workflowId: string;
  policyId: string;
  triggeringEventId: EventId;
  triggeringEventIds: EventId[];
  evidenceRefs: string[];
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
  suppressedUntil?: string;
  assignedResponder?: string;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
  escalationLevel: number;
  escalationPaused: boolean;
  escalationCancelled: boolean;
  escalationHistory: EscalationRecord[];
  resolution?: ResolutionDetails;
  sourceNote: 'application_compliance_alert';
}

export interface EvaluationBatchResult {
  processedEvents: number;
  ignoredDuplicateEvents: number;
  createdAlerts: Alert[];
  deduplicatedAlerts: Alert[];
}

export interface EscalationAction {
  alertId: AlertId;
  level: number;
  targets: string[];
  channels: NotificationChannel[];
  reason: string;
  escalatedAt: string;
}
