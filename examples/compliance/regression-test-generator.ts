import {
  RegressionTestCase,
  RegressionTestOutcome,
  VerificationRequirement,
  VerificationStatus,
} from './remediation-verification-types';
import { evaluateRequirement } from './remediation-verification';

function baseId(requirementId: string, kind: string, index: number): string {
  return `${requirementId}:${kind}:${index}`;
}

export function generateRegressionTests(requirement: VerificationRequirement): RegressionTestCase[] {
  const cases: RegressionTestCase[] = [];

  // Positive: expected corrected behavior.
  cases.push({
    testId: baseId(requirement.requirementId, 'positive', 1),
    requirementId: requirement.requirementId,
    name: `Positive: ${requirement.description}`,
    kind: 'positive',
    input: { ...requirement.expected, __scenario: 'expected' },
    expected: { status: 'passed' as VerificationStatus },
  });

  // Negative: reproduce the original unsafe condition.
  const negativeInput: Record<string, unknown> = { ...requirement.expected, __scenario: 'unsafe' };
  switch (requirement.checkType) {
    case 'transaction_outcome':
      negativeInput.successful = !Boolean(requirement.expected.successful);
      break;
    case 'network_match':
      negativeInput.network = `not-${String(requirement.expected.network || 'expected')}`;
      break;
    case 'operation_types':
      negativeInput.operationTypes = [];
      break;
    case 'account_signer_configuration':
      negativeInput.minSigners = Number(requirement.expected.minSigners ?? 1) + 99;
      break;
    case 'account_asset_state':
      negativeInput.minBalance = Number(requirement.expected.minBalance ?? 0) + 999999;
      break;
    case 'validation_failure_cleared':
      negativeInput.validationFailed = true;
      break;
    default:
      negativeInput.__invalid = true;
  }
  cases.push({
    testId: baseId(requirement.requirementId, 'negative', 1),
    requirementId: requirement.requirementId,
    name: `Negative: original unsafe condition for ${requirement.requirementId}`,
    kind: 'negative',
    input: negativeInput,
    expected: { status: 'failed' as VerificationStatus },
  });

  // Boundary case where applicable.
  if (requirement.checkType === 'account_asset_state' && requirement.expected.minBalance !== undefined) {
    cases.push({
      testId: baseId(requirement.requirementId, 'boundary', 1),
      requirementId: requirement.requirementId,
      name: `Boundary: exact minimum balance for ${requirement.requirementId}`,
      kind: 'boundary',
      input: { ...requirement.expected, __scenario: 'boundary' },
      expected: { status: 'passed' as VerificationStatus },
    });
  }
  if (requirement.checkType === 'account_signer_configuration' && requirement.expected.minSigners !== undefined) {
    cases.push({
      testId: baseId(requirement.requirementId, 'boundary', 1),
      requirementId: requirement.requirementId,
      name: `Boundary: exact signer count for ${requirement.requirementId}`,
      kind: 'boundary',
      input: { ...requirement.expected, __scenario: 'boundary' },
      expected: { status: 'passed' as VerificationStatus },
    });
  }

  return cases;
}

export function generateRegressionSuite(requirements: VerificationRequirement[]): RegressionTestCase[] {
  return requirements.flatMap(generateRegressionTests);
}

/**
 * Executes generated cases deterministically against in-memory evidence fixtures.
 * The caller supplies evidence by requirement id.
 */
export function runRegressionTests(
  cases: RegressionTestCase[],
  evidenceByRequirement: Record<string, Array<{ evidenceId: string; source: string; retrievedAt: string; network?: string; transactionHash?: string; accountId?: string; data?: Record<string, unknown>; unavailableReason?: string }>>,
  requirementsById: Record<string, VerificationRequirement>,
): RegressionTestOutcome[] {
  return cases.map((testCase) => {
    const requirement = requirementsById[testCase.requirementId];
    if (!requirement) {
      return {
        testId: testCase.testId,
        requirementId: testCase.requirementId,
        status: 'inconclusive',
        expected: testCase.expected,
        message: `Requirement ${testCase.requirementId} not found.`,
      };
    }

    const evidence = evidenceByRequirement[testCase.requirementId] || [];
    const result = evaluateRequirement(requirement, evidence);

    // For negative cases we expect failure; for positive/boundary we expect pass.
    const expectedStatus = testCase.expected.status as VerificationStatus;
    let status: VerificationStatus;
    if (result.status === 'inconclusive') {
      status = 'inconclusive';
    } else if (testCase.kind === 'negative') {
      status = result.status === 'failed' ? 'passed' : 'failed';
      // "passed" here means the negative test correctly detected the unsafe condition.
    } else {
      status = result.status === expectedStatus ? 'passed' : 'failed';
    }

    return {
      testId: testCase.testId,
      requirementId: testCase.requirementId,
      status,
      expected: testCase.expected,
      actual: { observedStatus: result.status, message: result.message, actual: result.actual },
      message:
        testCase.kind === 'negative'
          ? `Negative test ${status === 'passed' ? 'correctly detected' : 'did not detect'} the unsafe condition.`
          : result.message,
    };
  });
}
