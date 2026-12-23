import {
  InspectedEnvelope,
  PolicyEvaluationReport,
  PolicyOutcome,
  RuleEvaluationResult,
  TransactionPolicy,
} from '../transaction-policy-engine/types';

export type TestCaseCategory = 'positive' | 'negative' | 'boundary' | 'regression';

export type TestCaseStatus = 'passed' | 'failed' | 'skipped' | 'indeterminate';

export interface PolicyVersionRecord {
  policyId: string;
  version: string;
  policy: TransactionPolicy;
}

export interface PolicyTestCase {
  id: string;
  description: string;
  category: TestCaseCategory;
  policyId: string;
  policyVersion: string;
  input: InspectedEnvelope;
  expectedDecision: PolicyOutcome;
  expectedRuleOutcomes: Record<string, PolicyOutcome>;
  expectedExplanationContains?: string[];
  expectedManualReview?: boolean;
  skip?: boolean;
  skipReason?: string;
}

export interface PolicyTestCaseResult {
  testCaseId: string;
  description: string;
  category: TestCaseCategory;
  policyId: string;
  policyVersion: string;
  status: TestCaseStatus;
  expectedDecision: PolicyOutcome;
  actualDecision: PolicyOutcome | null;
  mismatches: string[];
  indeterminateReason?: string;
  explanation: string;
  ruleResults: RuleEvaluationResult[];
  evaluationReport?: PolicyEvaluationReport;
  submittedToNetwork: false;
}

export interface PolicyTestRunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  indeterminate: number;
}

export interface PolicyTestRunReport {
  generatedAt: string;
  policyId: string;
  policyVersion: string;
  deterministic: true;
  transactionsSubmitted: 0;
  summary: PolicyTestRunSummary;
  results: PolicyTestCaseResult[];
  passed: boolean;
  exitCode: number;
  disclaimer: string;
}

export interface TestCaseValidationResult {
  valid: boolean;
  errors: string[];
}

export interface PolicyChangeAcknowledgement {
  fixtureId: string;
  baselineDecision: PolicyOutcome;
  candidateDecision: PolicyOutcome;
  reason: string;
  acknowledgedBy: string;
}

export interface RuleOutcomeChange {
  ruleId: string;
  baselineOutcome: PolicyOutcome | null;
  candidateOutcome: PolicyOutcome | null;
  baselineStatus: RuleEvaluationResult['status'] | null;
  candidateStatus: RuleEvaluationResult['status'] | null;
  baselineReason: string | null;
  candidateReason: string | null;
  outcomeChanged: boolean;
  statusChanged: boolean;
  reasonChanged: boolean;
}

export interface PolicyVersionDifference {
  fixtureId: string;
  policyId: string;
  baselineVersion: string;
  candidateVersion: string;
  baselineDecision: PolicyOutcome;
  candidateDecision: PolicyOutcome;
  decisionChanged: boolean;
  newlyRejected: boolean;
  newlyApproved: boolean;
  manualReviewChanged: boolean;
  explanationChanged: boolean;
  baselineExplanation: string;
  candidateExplanation: string;
  ruleChanges: RuleOutcomeChange[];
  acknowledged: boolean;
  acknowledgement?: PolicyChangeAcknowledgement;
  requiresAcknowledgment: boolean;
}

export interface PolicyVersionComparisonReport {
  policyId: string;
  baselineVersion: string;
  candidateVersion: string;
  evaluatedAt: string;
  deterministic: true;
  transactionsSubmitted: 0;
  differences: PolicyVersionDifference[];
  unexpectedDifferences: PolicyVersionDifference[];
  acknowledgedDifferences: PolicyVersionDifference[];
  requiresAcknowledgment: boolean;
  exitCode: number;
  summary: {
    totalFixtures: number;
    changedFixtures: number;
    unexpectedChanges: number;
    acknowledgedChanges: number;
    newlyRejected: number;
    newlyApproved: number;
  };
}

export interface RegressionFixture {
  id: string;
  description: string;
  input: InspectedEnvelope;
}
