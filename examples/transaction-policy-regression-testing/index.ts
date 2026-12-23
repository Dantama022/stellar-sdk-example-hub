/**
 * Stellar Transaction Workflow Policy Testing and Regression Verification Framework
 * (ISSUE-492).
 *
 * Run: npx ts-node examples/transaction-policy-regression-testing/index.ts
 * JSON: npx ts-node examples/transaction-policy-regression-testing/index.ts --json
 * CI:   npx ts-node examples/transaction-policy-regression-testing/index.ts --ci
 */
import { FIXTURE_TIMESTAMP, listFixtures } from './fixtures';
import {
  createBaselinePolicies,
  createRegressionPolicyV2,
  createTreasuryPolicyV1,
  createTreasuryPolicyV2,
} from './policies';
import { comparePolicyVersions } from './regression-comparator';
import {
  formatPolicyComparisonConsole,
  formatPolicyComparisonJson,
  formatTestRunReportConsole,
  formatTestRunReportJson,
} from './report-generator';
import { createBaselineTestCases, createV2TestCases } from './test-cases';
import { PolicyTestRunner } from './test-runner';
import { PolicyTestCase, PolicyTestRunReport, PolicyVersionComparisonReport } from './types';

export * from './types';
export * from './test-case-schema';
export * from './fixtures';
export * from './policies';
export * from './test-cases';
export * from './test-runner';
export * from './regression-comparator';
export * from './report-generator';

export interface RegressionDemoScenario {
  baselineRun: PolicyTestRunReport;
  regressionRun: PolicyTestRunReport;
  regressionComparison: PolicyVersionComparisonReport;
  unacknowledgedComparison: PolicyVersionComparisonReport;
  correctedRun: PolicyTestRunReport;
  correctedComparison: PolicyVersionComparisonReport;
  expectedRegressionDetected: boolean;
  ciExitCode: number;
}

export function runDemoScenario(): RegressionDemoScenario {
  const runner = new PolicyTestRunner(createBaselinePolicies(), {
    evaluatedAt: FIXTURE_TIMESTAMP,
    generatedAt: FIXTURE_TIMESTAMP,
  });
  const v1 = createTreasuryPolicyV1();
  const v2 = createTreasuryPolicyV2();
  const regression = createRegressionPolicyV2();
  const baselineCases = createBaselineTestCases();

  const baselineRun = runner.runSuite(baselineCases);

  const regressionCases: PolicyTestCase[] = baselineCases.map((testCase) => ({
    ...testCase,
    id: testCase.id.replace(/^v1-/, 'regression-'),
    policyVersion: regression.version,
  }));
  const regressionRun = runner.runSuite(regressionCases);
  const regressionComparison = comparePolicyVersions(
    listFixtures(),
    v1,
    regression,
    { evaluatedAt: FIXTURE_TIMESTAMP },
  );

  const unacknowledgedComparison = comparePolicyVersions(
    listFixtures(),
    v1,
    v2,
    { evaluatedAt: FIXTURE_TIMESTAMP },
  );

  const correctedRun = runner.runSuite(createV2TestCases());
  const correctedComparison = comparePolicyVersions(
    listFixtures(),
    v1,
    v2,
    {
      evaluatedAt: FIXTURE_TIMESTAMP,
      acknowledgements: [
        {
          fixtureId: 'restricted-asset',
          baselineDecision: 'deny',
          candidateDecision: 'allow',
          reason: 'Policy v2 intentionally approves EURC for treasury transfers.',
          acknowledgedBy: 'treasury-policy-owner',
        },
      ],
    },
  );

  const expectedRegressionDetected =
    baselineRun.passed &&
    !regressionRun.passed &&
    regressionComparison.exitCode === 1 &&
    regressionComparison.summary.newlyRejected > 0 &&
    unacknowledgedComparison.requiresAcknowledgment &&
    correctedRun.passed &&
    correctedComparison.exitCode === 0 &&
    correctedComparison.summary.newlyApproved === 1;

  const ciExitCode =
    baselineRun.exitCode ||
    correctedRun.exitCode ||
    correctedComparison.exitCode ||
    (expectedRegressionDetected ? 0 : 1);

  return {
    baselineRun,
    regressionRun,
    regressionComparison,
    unacknowledgedComparison,
    correctedRun,
    correctedComparison,
    expectedRegressionDetected,
    ciExitCode,
  };
}

export interface RunDemoOptions {
  json?: boolean;
  ci?: boolean;
}

export function runDemo(options: RunDemoOptions = {}): void {
  const scenario = runDemoScenario();

  if (options.ci) {
    process.exitCode = scenario.ciExitCode;
  }

  if (options.json) {
    console.log(JSON.stringify(scenario, null, 2));
    return;
  }

  console.log('=== Policy Regression Testing Demonstration ===\n');
  console.log('Step 1: Baseline policy v1 test suite');
  console.log(formatTestRunReportConsole(scenario.baselineRun));
  console.log('\nStep 2: Deliberately faulty policy version test suite');
  console.log(formatTestRunReportConsole(scenario.regressionRun));
  console.log('\nStep 3: Baseline v1 vs deliberately faulty policy comparison');
  console.log(formatPolicyComparisonConsole(scenario.regressionComparison));
  console.log('\nStep 4: Unacknowledged intended v2 change is blocked');
  console.log(formatPolicyComparisonConsole(scenario.unacknowledgedComparison));
  console.log('\nStep 5: Corrected policy v2 test suite');
  console.log(formatTestRunReportConsole(scenario.correctedRun));
  console.log('\nStep 6: Baseline v1 vs corrected v2 with explicit acknowledgement');
  console.log(formatPolicyComparisonConsole(scenario.correctedComparison));
  console.log(
    `\nIntentional regression detected and expected v2 change acknowledged: ${
      scenario.expectedRegressionDetected ? 'yes' : 'no'
    }`,
  );
  console.log(`CI-compatible validation exit code: ${scenario.ciExitCode}`);
}

if (require.main === module) {
  runDemo({
    json: process.argv.includes('--json'),
    ci: process.argv.includes('--ci'),
  });
}
