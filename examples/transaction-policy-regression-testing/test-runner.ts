import { evaluateEnvelopeAgainstPolicy } from '../transaction-policy-engine/decision-engine';
import { PolicyEvaluationReport } from '../transaction-policy-engine/types';
import { validatePolicyTestCase, validatePolicyVersionRecord } from './test-case-schema';
import {
  PolicyTestCase,
  PolicyTestCaseResult,
  PolicyTestRunReport,
  PolicyTestRunSummary,
  PolicyVersionRecord,
} from './types';

export const DEFAULT_DETERMINISTIC_TIMESTAMP = '2026-01-01T00:00:00.000Z';

export const REGRESSION_TEST_DISCLAIMER =
  'Application-level policy regression testing only. Tests evaluate inspected transaction data offline using fixed fixtures and timestamps. They do not sign, submit, or verify transactions on the Stellar network and do not replace Stellar protocol validation.';

export interface PolicyTestRunnerOptions {
  evaluatedAt?: string;
  generatedAt?: string;
}

export function buildExplanationText(report: PolicyEvaluationReport): string {
  const ruleText = report.ruleResults
    .map((result) => `${result.ruleId} [${result.status}]: ${result.reason}`)
    .join(' ');
  return `${report.decisionReason} ${ruleText}`.trim();
}

function policyKey(policyId: string, version: string): string {
  return `${policyId}@${version}`;
}

function indeterminateResult(
  testCase: PolicyTestCase,
  reason: string,
): PolicyTestCaseResult {
  return {
    testCaseId: typeof testCase?.id === 'string' ? testCase.id : 'unknown',
    description: typeof testCase?.description === 'string' ? testCase.description : '',
    category: testCase?.category ?? 'negative',
    policyId: typeof testCase?.policyId === 'string' ? testCase.policyId : 'unknown',
    policyVersion: typeof testCase?.policyVersion === 'string' ? testCase.policyVersion : 'unknown',
    status: 'indeterminate',
    expectedDecision: testCase?.expectedDecision ?? 'deny',
    actualDecision: null,
    mismatches: [],
    indeterminateReason: reason,
    explanation: reason,
    ruleResults: [],
    submittedToNetwork: false,
  };
}

export class PolicyTestRunner {
  private readonly policies = new Map<string, PolicyVersionRecord>();
  private readonly evaluatedAt: string;
  private readonly generatedAt: string;

  constructor(policies: PolicyVersionRecord[], options: PolicyTestRunnerOptions = {}) {
    this.evaluatedAt = options.evaluatedAt ?? DEFAULT_DETERMINISTIC_TIMESTAMP;
    this.generatedAt = options.generatedAt ?? this.evaluatedAt;
    for (const record of policies) {
      if (record && typeof record.policyId === 'string' && typeof record.version === 'string') {
        this.policies.set(policyKey(record.policyId, record.version), record);
      }
    }
  }

  getRegisteredVersions(): string[] {
    return Array.from(this.policies.keys()).sort();
  }

  runCase(testCase: PolicyTestCase): PolicyTestCaseResult {
    const testValidation = validatePolicyTestCase(testCase);
    if (!testValidation.valid) {
      return indeterminateResult(
        testCase,
        `Invalid policy test fixture: ${testValidation.errors.join('; ')}`,
      );
    }

    if (testCase.skip) {
      return {
        testCaseId: testCase.id,
        description: testCase.description,
        category: testCase.category,
        policyId: testCase.policyId,
        policyVersion: testCase.policyVersion,
        status: 'skipped',
        expectedDecision: testCase.expectedDecision,
        actualDecision: null,
        mismatches: [],
        explanation: testCase.skipReason ?? 'Test case was explicitly skipped.',
        ruleResults: [],
        submittedToNetwork: false,
      };
    }

    const record = this.policies.get(policyKey(testCase.policyId, testCase.policyVersion));
    if (!record) {
      return indeterminateResult(
        testCase,
        `No policy registered for ${policyKey(testCase.policyId, testCase.policyVersion)}`,
      );
    }

    const policyValidation = validatePolicyVersionRecord(record);
    if (!policyValidation.valid) {
      return indeterminateResult(
        testCase,
        `Malformed policy definition: ${policyValidation.errors.join('; ')}`,
      );
    }

    let report: PolicyEvaluationReport;
    try {
      report = evaluateEnvelopeAgainstPolicy(testCase.input, record.policy, {
        evaluatedAt: this.evaluatedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return indeterminateResult(testCase, `Policy evaluation threw an error: ${message}`);
    }

    if (report.errors.length > 0) {
      return {
        ...indeterminateResult(
          testCase,
          `Policy evaluation completed with errors: ${report.errors.join('; ')}`,
        ),
        actualDecision: report.decision,
        explanation: buildExplanationText(report),
        ruleResults: report.ruleResults,
        evaluationReport: report,
      };
    }

    const mismatches: string[] = [];

    if (report.decision !== testCase.expectedDecision) {
      mismatches.push(
        `decision: expected "${testCase.expectedDecision}", received "${report.decision}"`,
      );
    }

    for (const [ruleId, expectedOutcome] of Object.entries(testCase.expectedRuleOutcomes)) {
      const actual = report.ruleResults.find((result) => result.ruleId === ruleId);
      if (!actual) {
        mismatches.push(
          `rule "${ruleId}": expected outcome "${expectedOutcome}", but the rule was not evaluated`,
        );
        continue;
      }
      if (actual.outcome !== expectedOutcome) {
        mismatches.push(
          `rule "${ruleId}": expected outcome "${expectedOutcome}", received "${actual.outcome}" (${actual.reason})`,
        );
      }
    }

    if (
      testCase.expectedManualReview !== undefined &&
      (report.decision === 'manual_review') !== testCase.expectedManualReview
    ) {
      mismatches.push(
        `manualReview: expected ${String(testCase.expectedManualReview)}, received ${String(
          report.decision === 'manual_review',
        )}`,
      );
    }

    const explanation = buildExplanationText(report);
    for (const expectedText of testCase.expectedExplanationContains ?? []) {
      if (!explanation.includes(expectedText)) {
        mismatches.push(`explanation: expected to contain "${expectedText}"`);
      }
    }

    return {
      testCaseId: testCase.id,
      description: testCase.description,
      category: testCase.category,
      policyId: testCase.policyId,
      policyVersion: testCase.policyVersion,
      status: mismatches.length === 0 ? 'passed' : 'failed',
      expectedDecision: testCase.expectedDecision,
      actualDecision: report.decision,
      mismatches,
      explanation,
      ruleResults: report.ruleResults,
      evaluationReport: report,
      submittedToNetwork: false,
    };
  }

  runSuite(testCases: PolicyTestCase[]): PolicyTestRunReport {
    const results = testCases.map((testCase) => this.runCase(testCase));
    const summary: PolicyTestRunSummary = {
      total: results.length,
      passed: 0,
      failed: 0,
      skipped: 0,
      indeterminate: 0,
    };

    for (const result of results) {
      switch (result.status) {
        case 'passed':
          summary.passed += 1;
          break;
        case 'failed':
          summary.failed += 1;
          break;
        case 'skipped':
          summary.skipped += 1;
          break;
        case 'indeterminate':
          summary.indeterminate += 1;
          break;
      }
    }

    const policyIds = Array.from(new Set(results.map((result) => result.policyId)));
    const policyVersions = Array.from(new Set(results.map((result) => result.policyVersion)));
    const passed = summary.failed === 0 && summary.indeterminate === 0;

    return {
      generatedAt: this.generatedAt,
      policyId: policyIds.length === 1 ? policyIds[0] : 'multiple',
      policyVersion: policyVersions.length === 1 ? policyVersions[0] : 'multiple',
      deterministic: true,
      transactionsSubmitted: 0,
      summary,
      results,
      passed,
      exitCode: passed ? 0 : 1,
      disclaimer: REGRESSION_TEST_DISCLAIMER,
    };
  }
}
