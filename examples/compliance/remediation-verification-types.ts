export type VerificationStatus =
  | 'pending'
  | 'passed'
  | 'failed'
  | 'inconclusive'
  | 'requires_manual_review';

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface QAFinding {
  findingId: string;
  description: string;
  severity: Severity;
  affectedAccounts: string[];
  transactionHashes: string[];
  timestamp: string;
  ruleId?: string;
}

export interface CorrectiveAction {
  actionId: string;
  findingId: string;
  description: string;
  expectedOutcome: string;
  owner?: string;
  completedAt?: string;
}

export interface VerificationRequirement {
  requirementId: string;
  findingId: string;
  description: string;
  checkType:
    | 'transaction_outcome'
    | 'account_signer_configuration'
    | 'network_match'
    | 'operation_types'
    | 'account_asset_state'
    | 'validation_failure_cleared'
    | 'custom';
  expected: Record<string, unknown>;
  required: boolean;
}

export interface EvidenceReference {
  evidenceId: string;
  source: string;
  retrievedAt: string;
  network?: string;
  transactionHash?: string;
  accountId?: string;
  data?: Record<string, unknown>;
  unavailableReason?: string;
}

export interface VerificationCheckResult {
  requirementId: string;
  checkType: VerificationRequirement['checkType'];
  status: VerificationStatus;
  expected: Record<string, unknown>;
  actual?: Record<string, unknown>;
  message: string;
  evidenceIds: string[];
}

export interface RegressionTestCase {
  testId: string;
  requirementId: string;
  name: string;
  kind: 'positive' | 'negative' | 'boundary';
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
}

export interface RegressionTestOutcome {
  testId: string;
  requirementId: string;
  status: VerificationStatus;
  expected: Record<string, unknown>;
  actual?: Record<string, unknown>;
  message: string;
}

export interface VerificationReport {
  reportId: string;
  finding: QAFinding;
  correctiveAction: CorrectiveAction;
  networkContext?: string;
  timestamp: string;
  evidence: EvidenceReference[];
  checks: VerificationCheckResult[];
  regressionTests: RegressionTestOutcome[];
  passedChecks: number;
  failedChecks: number;
  inconclusiveChecks: number;
  finalStatus: VerificationStatus;
  outstandingUncertainties: string[];
}

export interface TransactionEvidence {
  hash: string;
  network: string;
  successful: boolean;
  sourceAccount: string;
  operationTypes: string[];
  ledger?: number;
  createdAt?: string;
}

export interface AccountEvidence {
  accountId: string;
  network: string;
  signers: Array<{ key: string; weight: number; type?: string }>;
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number };
  balances: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
}

export interface EvidenceProvider {
  fetchTransaction(hash: string, network: string): Promise<TransactionEvidence>;
  fetchAccount(accountId: string, network: string): Promise<AccountEvidence>;
}
