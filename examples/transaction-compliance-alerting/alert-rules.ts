import { AlertValidationError } from './alert-model';
import { AlertRule, AlertRuleId, RuleCondition } from './types';

function hasAtLeastOneCondition(cond: RuleCondition): boolean {
  return Boolean(
    (cond.eventTypes && cond.eventTypes.length > 0) ||
      (cond.integrityStatuses && cond.integrityStatuses.length > 0) ||
      cond.requireEvidenceMissing ||
      cond.requireSubmissionFailure ||
      cond.requireUnauthorizedAttempt ||
      cond.requireRetentionViolation ||
      cond.requireAccessViolation ||
      cond.requireUnusualApprovalPattern ||
      (cond.evaluationOutcomes && cond.evaluationOutcomes.length > 0),
  );
}

export function validateAlertRule(rule: AlertRule): void {
  if (!rule.ruleId || !rule.ruleId.trim()) {
    throw new AlertValidationError('AlertRule requires non-empty ruleId');
  }
  if (!rule.name || !rule.name.trim()) {
    throw new AlertValidationError(`AlertRule "${rule.ruleId}" requires non-empty name`);
  }
  if (!rule.description || !rule.description.trim()) {
    throw new AlertValidationError(`AlertRule "${rule.ruleId}" requires non-empty description`);
  }
  if (rule.suppressionWindowMs < 0 || !Number.isFinite(rule.suppressionWindowMs)) {
    throw new AlertValidationError(
      `AlertRule "${rule.ruleId}" suppressionWindowMs must be >= 0`,
    );
  }
  if (!hasAtLeastOneCondition(rule.condition)) {
    throw new AlertValidationError(
      `AlertRule "${rule.ruleId}" must define at least one triggering condition`,
    );
  }

  if (rule.kind === 'threshold') {
    if (
      typeof rule.thresholdCount !== 'number' ||
      !Number.isInteger(rule.thresholdCount) ||
      rule.thresholdCount < 2
    ) {
      throw new AlertValidationError(
        `Threshold rule "${rule.ruleId}" requires integer thresholdCount >= 2`,
      );
    }
    if (
      typeof rule.evaluationWindowMs !== 'number' ||
      !Number.isFinite(rule.evaluationWindowMs) ||
      rule.evaluationWindowMs <= 0
    ) {
      throw new AlertValidationError(
        `Threshold rule "${rule.ruleId}" requires evaluationWindowMs > 0`,
      );
    }
  } else if (rule.thresholdCount !== undefined && rule.thresholdCount > 1) {
    throw new AlertValidationError(
      `Event-match rule "${rule.ruleId}" cannot specify thresholdCount > 1`,
    );
  }
}

export class AlertRuleRegistry {
  private readonly rules = new Map<AlertRuleId, AlertRule>();

  registerRule(rule: AlertRule): void {
    validateAlertRule(rule);
    if (this.rules.has(rule.ruleId)) {
      throw new AlertValidationError(`Duplicate ruleId "${rule.ruleId}"`);
    }
    this.rules.set(rule.ruleId, { ...rule, condition: { ...rule.condition } });
  }

  enableRule(ruleId: AlertRuleId): void {
    const rule = this.rules.get(ruleId);
    if (!rule) throw new AlertValidationError(`Unknown ruleId "${ruleId}"`);
    rule.enabled = true;
  }

  disableRule(ruleId: AlertRuleId): void {
    const rule = this.rules.get(ruleId);
    if (!rule) throw new AlertValidationError(`Unknown ruleId "${ruleId}"`);
    rule.enabled = false;
  }

  getRule(ruleId: AlertRuleId): AlertRule | undefined {
    const r = this.rules.get(ruleId);
    return r ? { ...r } : undefined;
  }

  getActiveRules(): AlertRule[] {
    return Array.from(this.rules.values())
      .filter((r) => r.enabled)
      .map((r) => ({ ...r }));
  }

  getAllRules(): AlertRule[] {
    return Array.from(this.rules.values()).map((r) => ({ ...r }));
  }
}

export function createDefaultComplianceRules(): AlertRule[] {
  return [
    {
      ruleId: 'rule-integrity-failure',
      name: 'Evidence Integrity Verification Failure',
      description: 'Triggers when compliance evidence fails cryptographic integrity verification.',
      category: 'evidence_integrity_failure',
      kind: 'event_match',
      enabled: true,
      defaultSeverity: 'high',
      condition: { integrityStatuses: ['invalid'] },
      suppressionWindowMs: 15 * 60 * 1000,
      escalationPolicyId: 'esc-high-priority',
      groupByFields: ['workflowId', 'policyId', 'environment', 'category'],
    },
    {
      ruleId: 'rule-repeated-submission-failure',
      name: 'Repeated Transaction Submission Failures',
      description: 'Triggers when >= 3 submission failures occur for a workflow/environment within 10 minutes.',
      category: 'transaction_submission_failure',
      kind: 'threshold',
      enabled: true,
      defaultSeverity: 'high',
      condition: { requireSubmissionFailure: true },
      thresholdCount: 3,
      evaluationWindowMs: 10 * 60 * 1000,
      suppressionWindowMs: 20 * 60 * 1000,
      escalationPolicyId: 'esc-high-priority',
      groupByFields: ['workflowId', 'environment', 'category'],
    },
    {
      ruleId: 'rule-missing-evidence',
      name: 'Missing Compliance Evidence',
      description: 'Triggers when required workflow compliance evidence is missing.',
      category: 'missing_compliance_evidence',
      kind: 'event_match',
      enabled: true,
      defaultSeverity: 'medium',
      condition: { requireEvidenceMissing: true },
      suppressionWindowMs: 30 * 60 * 1000,
      groupByFields: ['workflowId', 'category'],
    },
    {
      ruleId: 'rule-policy-rejection',
      name: 'Policy Evaluation Rejection Notice',
      description: 'Informational/low notice when a transaction is rejected by policy without security flags.',
      category: 'policy_evaluation_failure',
      kind: 'event_match',
      enabled: true,
      defaultSeverity: 'low',
      condition: { evaluationOutcomes: ['rejected'] },
      suppressionWindowMs: 5 * 60 * 1000,
      groupByFields: ['policyId', 'environment', 'category'],
    },
    {
      ruleId: 'rule-unauthorized-attempt',
      name: 'Unauthorized Transaction Attempt',
      description: 'Triggers on unauthorized transaction or access control violation.',
      category: 'unauthorized_transaction_attempt',
      kind: 'event_match',
      enabled: true,
      defaultSeverity: 'critical',
      condition: { requireUnauthorizedAttempt: true },
      suppressionWindowMs: 10 * 60 * 1000,
      escalationPolicyId: 'esc-high-priority',
      groupByFields: ['workflowId', 'environment', 'category'],
    },
  ];
}
