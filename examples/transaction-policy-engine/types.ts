export type PolicyOutcome = 'allow' | 'deny' | 'manual_review';

export type RuleSeverity = 'enforce' | 'warn';

export type NetworkId = 'public' | 'testnet' | 'futurenet' | 'standalone' | string;

export interface AssetIdentity {
  type: 'native' | 'credit_alphanum4' | 'credit_alphanum12';
  code: string;
  issuer?: string;
  /** Canonical identifier: "native" for XLM, or "CODE:ISSUER" for issued assets. */
  canonical: string;
}

export interface PolicyRuleBase {
  id: string;
  description?: string;
  enabled?: boolean;
  severity?: RuleSeverity;
  /** Outcome when this rule is violated (defaults to "deny" for enforce rules). */
  onViolation?: Exclude<PolicyOutcome, 'allow'>;
  /** Optional list of operation types this rule applies to (empty means all operations). */
  operationTypes?: string[];
}

export interface AllowedSourceAccountsRule extends PolicyRuleBase {
  type: 'allowed_source_accounts';
  accounts: string[];
}

export interface ApprovedDestinationsRule extends PolicyRuleBase {
  type: 'approved_destinations';
  accounts: string[];
}

export interface AllowedAssetsRule extends PolicyRuleBase {
  type: 'allowed_assets';
  /** Canonical asset IDs ("native" or "CODE:ISSUER"). */
  assets: string[];
}

export interface MaxPaymentAmountRule extends PolicyRuleBase {
  type: 'max_payment_amount';
  /** Complete canonical asset identity ("native" or "CODE:ISSUER"). */
  asset: string;
  /** Decimal string amount (e.g., "100.5000000"). */
  maxAmount: string;
  /** Optional destination-specific scope. */
  destination?: string;
}

export interface PermittedOperationsRule extends PolicyRuleBase {
  type: 'permitted_operations';
  operations: string[];
}

export interface MaxFeeRule extends PolicyRuleBase {
  type: 'max_fee';
  /** Maximum total fee in stroops as a non-negative integer string. */
  maxFeeStroops: string;
}

export interface RequiredAuthThresholdRule extends PolicyRuleBase {
  type: 'required_auth_threshold';
  /** Minimum number of attached signatures required by this application policy. */
  minSignatures: number;
}

export interface NetworkRestrictionRule extends PolicyRuleBase {
  type: 'network_restriction';
  allowedNetworks: NetworkId[];
}

export type PolicyRule =
  | AllowedSourceAccountsRule
  | ApprovedDestinationsRule
  | AllowedAssetsRule
  | MaxPaymentAmountRule
  | PermittedOperationsRule
  | MaxFeeRule
  | RequiredAuthThresholdRule
  | NetworkRestrictionRule;

export interface TransactionPolicy {
  version: string;
  name: string;
  description?: string;
  rules: PolicyRule[];
  metadata?: Record<string, string>;
}

export interface InspectedOperation {
  index: number;
  type: string;
  source?: string;
  destination?: string;
  asset?: AssetIdentity;
  amount?: string;
  rawSummary: Record<string, unknown>;
}

export interface InspectedTimeBounds {
  minTime: string;
  maxTime: string;
}

export interface InspectedEnvelope {
  envelopeType: 'transaction' | 'fee_bump';
  envelopeHash: string;
  envelopeFingerprint: string;
  networkPassphrase: string;
  networkId: NetworkId;
  sourceAccount: string;
  feeStroops: string;
  sequence?: string;
  timeBounds?: InspectedTimeBounds;
  signatureCount: number;
  signatureHints: string[];
  operations: InspectedOperation[];
  innerTransaction?: {
    envelopeHash: string;
    sourceAccount: string;
    feeStroops: string;
    signatureCount: number;
  };
  /** Explicit reminder: envelope inspection alone does not verify cryptographic signatures. */
  signaturesVerified: false;
}

export interface RuleEvaluationResult {
  ruleId: string;
  ruleType: PolicyRule['type'];
  severity: RuleSeverity;
  status: 'pass' | 'fail' | 'warn' | 'skipped';
  outcome: PolicyOutcome;
  reason: string;
  operationIndices?: number[];
  details?: Record<string, unknown>;
}

export interface PolicyEvaluationReport {
  transactionHash: string | null;
  envelopeFingerprint: string | null;
  networkId: string | null;
  sourceAccount: string | null;
  policyVersion: string;
  policyName: string;
  evaluatedAt: string;
  decision: PolicyOutcome;
  decisionReason: string;
  ruleResults: RuleEvaluationResult[];
  failedChecks: RuleEvaluationResult[];
  warningChecks: RuleEvaluationResult[];
  manualReviewChecks: RuleEvaluationResult[];
  errors: string[];
  disclaimer: string;
}

export interface PolicyValidationResult {
  valid: boolean;
  errors: string[];
}
