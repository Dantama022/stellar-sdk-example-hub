import { FindingError, FindingsRegistry } from './qa-findings';
import {
  Actor,
  ClassificationRule,
  FINDING_CATEGORIES,
  Finding,
  FindingCategory,
  SEVERITIES,
  Severity,
} from './types';

export const DEFAULT_CLASSIFICATION_RULES: ClassificationRule[] = [
  {
    ruleId: 'R-unauth-access',
    whenSignals: ['unauthorized_access'],
    category: 'unauthorized_evidence_access',
    severity: 'critical',
    rationale: 'Access outside granted scope',
  },
  {
    ruleId: 'R-integrity',
    whenSignals: ['hash_mismatch'],
    category: 'broken_integrity_verification',
    severity: 'high',
    rationale: 'Stored evidence hash does not match recomputed hash',
  },
  {
    ruleId: 'R-missing',
    whenSignals: ['evidence_not_found'],
    category: 'missing_evidence',
    severity: 'high',
    rationale: 'Referenced evidence record could not be located',
  },
  {
    ruleId: 'R-retention',
    whenSignals: ['retention_date_mismatch'],
    category: 'retention_calculation_error',
    severity: 'medium',
    rationale: 'Recorded retention date differs from policy calculation',
  },
  {
    ruleId: 'R-policy',
    whenSignals: ['wrong_policy_version'],
    category: 'incorrect_policy_application',
    severity: 'medium',
    rationale: 'Decision applied a policy version not in force',
  },
  {
    ruleId: 'R-audit',
    whenSignals: ['audit_gap'],
    category: 'missing_audit_history',
    severity: 'medium',
    rationale: 'Audit trail has gaps',
  },
  {
    ruleId: 'R-decision',
    whenSignals: ['decision_conflict'],
    category: 'inconsistent_reviewer_decision',
    severity: 'medium',
    rationale: 'Decision conflicts with comparable reviews',
  },
  {
    ruleId: 'R-metadata',
    whenSignals: ['metadata_incomplete'],
    category: 'incomplete_metadata',
    severity: 'low',
    rationale: 'Required evidence metadata fields are empty',
  },
  {
    ruleId: 'R-docs',
    whenSignals: ['weak_documentation'],
    category: 'inadequate_supporting_documentation',
    severity: 'low',
    rationale: 'Supporting documentation does not substantiate the decision',
  },
];

export function validateClassification(category: string, severity: string): void {
  if (!(FINDING_CATEGORIES as readonly string[]).includes(category)) {
    throw new FindingError('invalid_classification', `Unknown finding category "${category}"`);
  }
  if (!(SEVERITIES as readonly string[]).includes(severity)) {
    throw new FindingError('invalid_classification', `Unknown severity "${severity}"`);
  }
}

/** First rule (in order) whose signals are all present wins, so results are deterministic. */
export function matchRule(
  finding: Finding,
  rules: ClassificationRule[],
): ClassificationRule | undefined {
  return rules.find(
    (r) => r.whenSignals.length > 0 && r.whenSignals.every((s) => finding.signals.includes(s)),
  );
}

function patternOf(
  reg: FindingsRegistry,
  f: Finding,
  category: FindingCategory,
): 'isolated' | 'recurring' {
  const same = reg
    .list()
    .filter(
      (o) =>
        o.findingId !== f.findingId &&
        o.category === category &&
        o.policyVersion === f.policyVersion,
    ).length;
  return same + 1 >= reg.config.recurrenceThreshold ? 'recurring' : 'isolated';
}

function apply(
  reg: FindingsRegistry,
  f: Finding,
  c: {
    category: FindingCategory;
    severity: Severity;
    rationale: string;
    method: 'rule' | 'manual';
    ruleId?: string;
  },
  actor: Actor,
): Finding {
  validateClassification(c.category, c.severity);
  if (!c.rationale?.trim())
    throw new FindingError('invalid_classification', 'Classification rationale is required');
  const reclassify = ['classified', 'assigned', 'investigating'].includes(f.status);
  if (!reclassify && f.status !== 'detected' && f.status !== 'reopened') {
    throw new FindingError('invalid_transition', `Cannot classify finding in status ${f.status}`);
  }
  reg.authorize(actor, 'classified');
  const previous = f.classificationHistory[f.classificationHistory.length - 1];
  f.classificationHistory.push({
    sequence: f.classificationHistory.length,
    ...c,
    pattern: patternOf(reg, f, c.category),
    actorId: actor.actorId,
    at: reg.clock(),
  });
  f.category = c.category;
  f.severity = c.severity;
  const details =
    `${c.method} ${c.ruleId ?? ''} ${c.category}/${c.severity}: ${c.rationale}`.replace(
      /\s+/g,
      ' ',
    );
  if (reclassify) {
    reg.audit(
      f,
      actor.actorId,
      'reclassified',
      `${previous ? `${previous.category}/${previous.severity} -> ` : ''}${details}`,
    );
  } else {
    reg.transition(f, 'classified', actor, details);
  }
  return f;
}

export function classifyByRules(
  reg: FindingsRegistry,
  findingId: string,
  actor: Actor,
  rules: ClassificationRule[] = DEFAULT_CLASSIFICATION_RULES,
): Finding {
  const f = reg.get(findingId);
  const rule = matchRule(f, rules);
  if (!rule) {
    throw new FindingError(
      'invalid_classification',
      `No rule matches signals [${f.signals.join(', ')}]; classify manually`,
    );
  }
  return apply(
    reg,
    f,
    {
      category: rule.category,
      severity: rule.severity,
      rationale: rule.rationale,
      method: 'rule',
      ruleId: rule.ruleId,
    },
    actor,
  );
}

export function classifyManually(
  reg: FindingsRegistry,
  findingId: string,
  input: { category: FindingCategory; severity: Severity; rationale: string },
  actor: Actor,
): Finding {
  return apply(reg, reg.get(findingId), { ...input, method: 'manual' }, actor);
}
