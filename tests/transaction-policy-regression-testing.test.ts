import {
  comparePolicyVersions,
  createBaselinePolicies,
  createBaselineTestCases,
  createRegressionPolicyV2,
  createTreasuryPolicyV1,
  createTreasuryPolicyV2,
  createV2TestCases,
  FIXTURES,
  formatPolicyComparisonConsole,
  formatPolicyComparisonJson,
  formatTestRunReportConsole,
  formatTestRunReportJson,
  listFixtures,
  MALFORMED_FIXTURES,
  PolicyTestRunner,
  runDemoScenario,
  validateEnvelopeFixture,
  validatePolicyTestCase,
  validatePolicyVersionRecord,
} from '../examples/transaction-policy-regression-testing';
import { PolicyTestCase, PolicyVersionRecord } from '../examples/transaction-policy-regression-testing/types';

describe('transaction-policy-regression-testing', () => {
  it('validates fixtures and rejects malformed inputs', () => {
    expect(validateEnvelopeFixture(FIXTURES['valid-native-payment'].input).valid).toBe(true);
    expect(validateEnvelopeFixture(MALFORMED_FIXTURES.missingSource).valid).toBe(false);
    expect(validateEnvelopeFixture(MALFORMED_FIXTURES.emptyOperations).valid).toBe(false);
    expect(validateEnvelopeFixture(MALFORMED_FIXTURES.invalidAssetMetadata.input).valid).toBe(false);
  });

  it('runs the baseline suite deterministically with all cases passing', () => {
    const runner = new PolicyTestRunner(createBaselinePolicies());
    const first = runner.runSuite(createBaselineTestCases());
    const second = runner.runSuite(createBaselineTestCases());

    expect(first.summary).toEqual({ total: 11, passed: 11, failed: 0, skipped: 0, indeterminate: 0 });
    expect(first.passed).toBe(true);
    expect(first.exitCode).toBe(0);
    expect(first.transactionsSubmitted).toBe(0);
    expect(formatTestRunReportJson(first)).toBe(formatTestRunReportJson(second));
    expect(first.results.every((result) => result.submittedToNetwork === false)).toBe(true);
  });

  it('covers boundary values, restricted assets, unsupported operations, and missing authorization evidence', () => {
    const runner = new PolicyTestRunner(createBaselinePolicies());
    const report = runner.runSuite(createBaselineTestCases());
    const byId = new Map(report.results.map((result) => [result.testCaseId, result]));

    expect(byId.get('v1-amount-below-limit')?.actualDecision).toBe('allow');
    expect(byId.get('v1-amount-at-limit')?.actualDecision).toBe('allow');
    expect(byId.get('v1-amount-above-limit')?.actualDecision).toBe('deny');
    expect(byId.get('v1-restricted-asset')?.actualDecision).toBe('deny');
    expect(byId.get('v1-soroban-invocation')?.actualDecision).toBe('deny');
    expect(byId.get('v1-insufficient-authorization')?.actualDecision).toBe('manual_review');
  });

  it('detects a deliberately introduced regression and reports unexpected decision changes', () => {
    const v1 = createTreasuryPolicyV1();
    const regression = createRegressionPolicyV2();
    const comparison = comparePolicyVersions(listFixtures(), v1, regression);

    expect(comparison.exitCode).toBe(1);
    expect(comparison.requiresAcknowledgment).toBe(true);
    expect(comparison.summary.newlyRejected).toBeGreaterThan(0);
    expect(comparison.unexpectedDifferences.length).toBeGreaterThan(0);
    expect(comparison.differences.some((difference) => difference.fixtureId === 'valid-native-payment')).toBe(true);
    expect(comparison.differences.find((difference) => difference.fixtureId === 'valid-native-payment')?.newlyRejected).toBe(true);
  });

  it('requires explicit acknowledgement for intended decision changes', () => {
    const v1 = createTreasuryPolicyV1();
    const v2 = createTreasuryPolicyV2();
    const unacknowledged = comparePolicyVersions(listFixtures(), v1, v2);

    expect(unacknowledged.requiresAcknowledgment).toBe(true);
    expect(unacknowledged.summary.newlyApproved).toBe(1);

    const acknowledged = comparePolicyVersions(listFixtures(), v1, v2, {
      acknowledgements: [
        {
          fixtureId: 'restricted-asset',
          baselineDecision: 'deny',
          candidateDecision: 'allow',
          reason: 'EURC is intentionally approved in v2.',
          acknowledgedBy: 'policy-owner',
        },
      ],
    });

    expect(acknowledged.requiresAcknowledgment).toBe(false);
    expect(acknowledged.exitCode).toBe(0);
    expect(acknowledged.summary.acknowledgedChanges).toBe(1);
    expect(acknowledged.acknowledgedDifferences[0].fixtureId).toBe('restricted-asset');
  });

  it('detects explanation and rule-outcome differences across policy versions', () => {
    const v1 = createTreasuryPolicyV1();
    const regression = createRegressionPolicyV2();
    const comparison = comparePolicyVersions(listFixtures(), v1, regression);
    const changed = comparison.differences.find((difference) => difference.fixtureId === 'amount-above-limit');

    expect(changed).toBeDefined();
    expect(changed?.explanationChanged).toBe(true);
    expect(changed?.ruleChanges.some((change) => change.ruleId === 'max-payment-native')).toBe(true);
  });

  it('marks invalid test cases, missing policies, and malformed policies as indeterminate', () => {
    const missingPolicyCase: PolicyTestCase = {
      ...createBaselineTestCases()[0],
      policyId: 'missing-policy',
    };
    const malformedRecord = {
      policyId: 'broken',
      version: '1.0.0',
      policy: { version: '1.0.0', name: '', rules: [] },
    } as unknown as PolicyVersionRecord;

    expect(validatePolicyVersionRecord(malformedRecord).valid).toBe(false);

    const runner = new PolicyTestRunner([...createBaselinePolicies(), malformedRecord]);
    const missingResult = runner.runCase(missingPolicyCase);
    expect(missingResult.status).toBe('indeterminate');

    const malformedResult = runner.runCase({
      ...createBaselineTestCases()[0],
      policyId: 'broken',
      policyVersion: '1.0.0',
    });
    expect(malformedResult.status).toBe('indeterminate');

    const invalidFixtureResult = runner.runCase({
      ...createBaselineTestCases()[0],
      input: MALFORMED_FIXTURES.missingSource,
    });
    expect(invalidFixtureResult.status).toBe('indeterminate');
    expect(validatePolicyTestCase({ id: '', input: {} }).valid).toBe(false);
  });

  it('reports skipped and failed test cases with non-zero exit codes', () => {
    const runner = new PolicyTestRunner(createBaselinePolicies(), {
      evaluatedAt: '2026-01-01T00:00:00.000Z',
    });
    const skippedCase: PolicyTestCase = {
      ...createBaselineTestCases()[0],
      id: 'skipped-case',
      skip: true,
      skipReason: 'Disabled for maintenance window.',
    };
    const mismatchedCase: PolicyTestCase = {
      ...createBaselineTestCases()[0],
      id: 'mismatched-case',
      expectedDecision: 'deny',
    };
    const report = runner.runSuite([skippedCase, mismatchedCase]);

    expect(report.summary.skipped).toBe(1);
    expect(report.summary.failed).toBe(1);
    expect(report.exitCode).toBe(1);
    expect(report.results[0].explanation).toContain('maintenance');
    expect(report.results[1].mismatches[0]).toContain('decision');
  });

  it('produces JSON and human-readable reports and demonstrates the full scenario', () => {
    const scenario = runDemoScenario();
    expect(scenario.baselineRun.passed).toBe(true);
    expect(scenario.regressionRun.passed).toBe(false);
    expect(scenario.regressionRun.exitCode).toBe(1);
    expect(scenario.regressionComparison.exitCode).toBe(1);
    expect(scenario.unacknowledgedComparison.requiresAcknowledgment).toBe(true);
    expect(scenario.correctedRun.passed).toBe(true);
    expect(scenario.correctedComparison.exitCode).toBe(0);
    expect(scenario.expectedRegressionDetected).toBe(true);
    expect(scenario.ciExitCode).toBe(0);

    const runJson = JSON.parse(formatTestRunReportJson(scenario.baselineRun));
    expect(runJson.summary.passed).toBe(11);
    expect(formatTestRunReportConsole(scenario.baselineRun)).toContain('Passed:');

    const comparisonJson = JSON.parse(formatPolicyComparisonJson(scenario.regressionComparison));
    expect(comparisonJson.exitCode).toBe(1);
    expect(formatPolicyComparisonConsole(scenario.regressionComparison)).toContain('NEWLY REJECTED');
    expect(formatPolicyComparisonConsole(scenario.correctedComparison)).toContain('acknowledged by');
  });
});
