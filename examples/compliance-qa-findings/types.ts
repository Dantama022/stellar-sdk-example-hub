export const FINDING_CATEGORIES = [
  'missing_evidence',
  'incomplete_metadata',
  'incorrect_policy_application',
  'retention_calculation_error',
  'broken_integrity_verification',
  'missing_audit_history',
  'inconsistent_reviewer_decision',
  'unauthorized_evidence_access',
  'inadequate_supporting_documentation',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type FindingStatus =
  | 'detected'
  | 'classified'
  | 'assigned'
  | 'investigating'
  | 'remediation_proposed'
  | 'remediation_approved'
  | 'remediation_implemented'
  | 'verified'
  | 'closed'
  | 'reopened';

export type Role = 'qa_reviewer' | 'compliance_manager' | 'remediation_owner' | 'verifier';

export interface Actor {
  actorId: string;
  roles: Role[];
}

export interface ClassificationRecord {
  sequence: number;
  category: FindingCategory;
  severity: Severity;
  rationale: string;
  method: 'rule' | 'manual';
  ruleId?: string;
  /** Isolated, or one of a recurring pattern (same category and policy version). */
  pattern: 'isolated' | 'recurring';
  actorId: string;
  at: string;
}

export interface RemediationAction {
  actionId: string;
  description: string;
  implementedBy?: string;
  status: 'planned' | 'completed';
  evidenceRefs: string[];
  completedAt?: string;
}

export interface RemediationDependency {
  dependencyId: string;
  description: string;
  resolved: boolean;
}

export interface VerificationRecord {
  sequence: number;
  verifierId: string;
  expectedOutcome: string;
  actualOutcome: string;
  evidenceRefs: string[];
  passed: boolean;
  failures: string[];
  /** Remediation cycle: increments each time the finding is reopened. */
  cycle: number;
  at: string;
}

export interface FindingAuditEvent {
  sequence: number;
  at: string;
  actorId: string;
  action: string;
  fromStatus?: FindingStatus;
  toStatus?: FindingStatus;
  details: string;
}

export interface FindingInput {
  findingId: string;
  samplingRunId: string;
  qaReviewId: string;
  evidenceId: string;
  /** Synthetic Stellar transaction hash, where the evidence relates to one. */
  transactionHash?: string;
  networkId: string;
  workflowId?: string;
  policyId: string;
  policyVersion: string;
  /** Machine-readable observations used by classification rules, e.g. "hash_mismatch". */
  signals: string[];
  impactDescription: string;
  evidenceSensitivity: 'low' | 'medium' | 'high';
  complianceImpact: 'minimal' | 'internal' | 'regulatory';
  affectedRecords: number;
}

export interface Finding extends FindingInput {
  status: FindingStatus;
  category?: FindingCategory;
  severity?: Severity;
  detectedAt: string;
  ownerId?: string;
  targetDate?: string;
  resolvedAt?: string;
  escalated: boolean;
  classificationHistory: ClassificationRecord[];
  remediationActions: RemediationAction[];
  dependencies: RemediationDependency[];
  verifications: VerificationRecord[];
  audit: FindingAuditEvent[];
}

export interface ClassificationRule {
  ruleId: string;
  /** Rule matches when the finding has every one of these signals. */
  whenSignals: string[];
  category: FindingCategory;
  severity: Severity;
  rationale: string;
}

export interface PriorityFactor {
  factor: string;
  value: string;
  points: number;
}

export interface PriorityResult {
  level: 'P1' | 'P2' | 'P3' | 'P4';
  points: number;
  factors: PriorityFactor[];
  explanation: string;
}

export interface RecurrenceGroup {
  key: string;
  category: FindingCategory;
  policyVersion: string;
  count: number;
  frequency: number;
  findingIds: string[];
  evidenceIds: string[];
  workflowCounts: Record<string, number>;
  recurring: boolean;
  possibleSystemicWeakness: boolean;
}

export interface FindingsConfig {
  /** Roles allowed to move a finding into each status. */
  transitionRoles: Record<FindingStatus, Role[]>;
  /** Passed verifications (since the last reopen) required before closure. */
  requiredVerifications: number;
  recurrenceThreshold: number;
  dueSoonDays: number;
}
