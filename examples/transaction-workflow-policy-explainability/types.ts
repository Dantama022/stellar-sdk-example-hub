/**
 * Types for transaction workflow policy evaluation and decision explainability (ISSUE-491).
 * Evaluates workflows against configurable policies and produces explainable decisions.
 */

/** Rule evaluation outcome */
export type RuleOutcome = 'PASSED' | 'FAILED' | 'SKIPPED' | 'INDETERMINATE' | 'REQUIRES_REVIEW';

/** Overall policy decision */
export type PolicyDecision = 'APPROVED' | 'REJECTED' | 'PENDING' | 'REQUIRES_REVIEW';

/** Supported comparison operators */
export type Operator =
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'less_than'
  | 'greater_or_equal'
  | 'less_or_equal'
  | 'contains'
  | 'not_contains'
  | 'in'
  | 'not_in'
  | 'exists'
  | 'not_exists'
  | 'matches_regex';

/** Logical combinator */
export type LogicalOperator = 'AND' | 'OR' | 'NOT';

/** Rule definition */
export interface Rule {
  /** Rule identifier */
  ruleId: string;

  /** Human-readable description */
  description: string;

  /** Field to evaluate */
  field: string;

  /** Comparison operator */
  operator: Operator;

  /** Expected value (type depends on operator) */
  expectedValue?: unknown;

  /** Whether rule failure blocks approval */
  blocking: boolean;

  /** Priority (higher = evaluated first) */
  priority?: number;
}

/** Composite rule with logical operators */
export interface CompositeRule {
  /** Composite rule ID */
  ruleId: string;

  /** Description */
  description: string;

  /** Logical operator */
  operator: LogicalOperator;

  /** Sub-rules */
  rules: Array<Rule | CompositeRule>;

  /** Whether failure blocks approval */
  blocking: boolean;
}

/** Policy definition */
export interface PolicyDefinition {
  /** Policy identifier */
  policyId: string;

  /** Policy version */
  version: string;

  /** Policy name */
  name: string;

  /** Description */
  description: string;

  /** Applicable workflow types */
  applicableTo: string[];

  /** Rules */
  rules: Array<Rule | CompositeRule>;

  /** Evaluation priority */
  priority: number;
}

/** Rule evaluation result */
export interface RuleEvaluationResult {
  /** Rule ID */
  ruleId: string;

  /** Rule description */
  description: string;

  /** Evaluation outcome */
  outcome: RuleOutcome;

  /** Expected condition */
  expectedCondition: string;

  /** Observed value */
  observedValue: unknown;

  /** Expected value */
  expectedValue: unknown;

  /** Failure reason (if applicable) */
  failureReason?: string;

  /** Blocking rule */
  blocking: boolean;
}

/** Policy evaluation result */
export interface PolicyEvaluationResult {
  /** Policy ID */
  policyId: string;

  /** Policy version */
  version: string;

  /** Overall decision */
  decision: PolicyDecision;

  /** Rule evaluation results */
  ruleResults: RuleEvaluationResult[];

  /** Passed rules count */
  passedRules: number;

  /** Failed rules count */
  failedRules: number;

  /** Blocking failures count */
  blockingFailures: number;

  /** Explanation */
  explanation: string;

  /** Evaluation timestamp */
  evaluatedAt: string;
}

/** Combined evaluation result (multiple policies) */
export interface CombinedEvaluationResult {
  /** Workflow ID */
  workflowId: string;

  /** Action ID */
  actionId: string;

  /** Overall decision */
  decision: PolicyDecision;

  /** Individual policy results */
  policyResults: PolicyEvaluationResult[];

  /** Conflicting policies (if any) */
  conflicts: PolicyConflict[];

  /** Final explanation */
  explanation: string;

  /** Evaluation timestamp */
  evaluatedAt: string;
}

/** Policy conflict */
export interface PolicyConflict {
  /** Conflicting policy IDs */
  policies: string[];

  /** Conflict type */
  conflictType: 'approval_rejection' | 'precedence_ambiguity';

  /** Explanation */
  explanation: string;

  /** Resolution */
  resolution: 'reject' | 'review' | 'precedence';
}

/** Stellar transaction context for evaluation */
export interface TransactionContext {
  /** Network passphrase */
  network: string;

  /** Source account */
  sourceAccount: string;

  /** Destination account (if applicable) */
  destinationAccount?: string;

  /** Asset code */
  assetCode?: string;

  /** Asset issuer */
  assetIssuer?: string;

  /** Amount (in stroops or base units) */
  amount?: string;

  /** Fee */
  fee?: string;

  /** Operation type */
  operationType?: string;

  /** Transaction memo */
  memo?: string;

  /** Custom context fields */
  [key: string]: unknown;
}

/** Policy evaluation input */
export interface PolicyEvaluationInput {
  /** Workflow ID */
  workflowId: string;

  /** Action ID */
  actionId: string;

  /** Transaction context */
  context: TransactionContext;

  /** Applicable policies */
  policies: PolicyDefinition[];
}

/** Policy validation result */
export interface PolicyValidationResult {
  /** Whether policy is valid */
  valid: boolean;

  /** Validation errors */
  errors: string[];
}

/** Storage interfaces */
export interface PolicyStore {
  save(policy: PolicyDefinition): Promise<void>;
  load(policyId: string): Promise<PolicyDefinition | null>;
  loadByVersion(policyId: string, version: string): Promise<PolicyDefinition | null>;
  listAll(): Promise<PolicyDefinition[]>;
  listByWorkflowType(workflowType: string): Promise<PolicyDefinition[]>;
}

export interface EvaluationAuditStore {
  record(result: CombinedEvaluationResult): Promise<void>;
  load(workflowId: string, actionId: string): Promise<CombinedEvaluationResult | null>;
  listByWorkflow(workflowId: string): Promise<CombinedEvaluationResult[]>;
}
