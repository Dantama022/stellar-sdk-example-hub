import { validatePolicy } from '../transaction-policy-engine/policy-validator';
import { PolicyOutcome, TestCaseCategory } from './types';
import {
  PolicyTestCase,
  PolicyVersionRecord,
  TestCaseValidationResult,
} from './types';

const VALID_CATEGORIES: ReadonlySet<string> = new Set<TestCaseCategory>([
  'positive',
  'negative',
  'boundary',
  'regression',
]);

const VALID_DECISIONS: ReadonlySet<string> = new Set<PolicyOutcome>([
  'allow',
  'deny',
  'manual_review',
]);

const INTEGER_STRING = /^\d+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validates an inspected transaction envelope fixture before it can be executed
 * by the policy test runner. Validation is intentionally offline and only
 * checks structural completeness; it never submits or verifies signatures.
 */
export function validateEnvelopeFixture(input: unknown): TestCaseValidationResult {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return { valid: false, errors: ['input: envelope fixture must be a non-null object'] };
  }

  if (input.envelopeType !== 'transaction' && input.envelopeType !== 'fee_bump') {
    errors.push('input.envelopeType: must be "transaction" or "fee_bump"');
  }
  if (!isNonEmptyString(input.sourceAccount)) {
    errors.push('input.sourceAccount: non-empty Stellar account identifier is required');
  }
  if (!isNonEmptyString(input.networkPassphrase)) {
    errors.push('input.networkPassphrase: non-empty network passphrase is required');
  }
  if (!isNonEmptyString(input.networkId)) {
    errors.push('input.networkId: non-empty network identifier is required');
  }
  if (!isNonEmptyString(input.envelopeHash)) {
    errors.push('input.envelopeHash: non-empty envelope hash is required');
  }
  if (!isNonEmptyString(input.envelopeFingerprint)) {
    errors.push('input.envelopeFingerprint: non-empty envelope fingerprint is required');
  }
  if (typeof input.feeStroops !== 'string' || !INTEGER_STRING.test(input.feeStroops)) {
    errors.push('input.feeStroops: non-negative integer string is required');
  }
  if (
    typeof input.signatureCount !== 'number' ||
    !Number.isInteger(input.signatureCount) ||
    input.signatureCount < 0
  ) {
    errors.push('input.signatureCount: non-negative integer is required');
  }

  if (!Array.isArray(input.operations) || input.operations.length === 0) {
    errors.push('input.operations: at least one inspected operation is required');
  } else {
    input.operations.forEach((operation, index) => {
      if (!isRecord(operation)) {
        errors.push(`input.operations[${index}]: operation must be an object`);
        return;
      }
      if (
        typeof operation.index !== 'number' ||
        !Number.isInteger(operation.index) ||
        operation.index < 0
      ) {
        errors.push(`input.operations[${index}].index: non-negative integer is required`);
      }
      if (!isNonEmptyString(operation.type)) {
        errors.push(`input.operations[${index}].type: non-empty operation type is required`);
      }
      if (operation.asset !== undefined) {
        if (!isRecord(operation.asset) || !isNonEmptyString(operation.asset.canonical)) {
          errors.push(
            `input.operations[${index}].asset: when present, asset.canonical must be a non-empty string`,
          );
        }
      }
    });
  }

  return { valid: errors.length === 0, errors };
}

export function validatePolicyTestCase(testCase: unknown): TestCaseValidationResult {
  const errors: string[] = [];

  if (!isRecord(testCase)) {
    return { valid: false, errors: ['test case must be a non-null object'] };
  }

  const candidate = testCase as Partial<PolicyTestCase>;

  if (!isNonEmptyString(candidate.id)) {
    errors.push('id: non-empty string is required');
  }
  if (!isNonEmptyString(candidate.description)) {
    errors.push('description: non-empty string is required');
  }
  if (!isNonEmptyString(candidate.category) || !VALID_CATEGORIES.has(candidate.category)) {
    errors.push('category: must be positive, negative, boundary, or regression');
  }
  if (!isNonEmptyString(candidate.policyId)) {
    errors.push('policyId: non-empty string is required');
  }
  if (!isNonEmptyString(candidate.policyVersion)) {
    errors.push('policyVersion: non-empty string is required');
  }
  if (!isNonEmptyString(candidate.expectedDecision) || !VALID_DECISIONS.has(candidate.expectedDecision)) {
    errors.push('expectedDecision: must be allow, deny, or manual_review');
  }

  if (!isRecord(candidate.expectedRuleOutcomes)) {
    errors.push('expectedRuleOutcomes: object mapping rule IDs to outcomes is required');
  } else {
    for (const [ruleId, outcome] of Object.entries(candidate.expectedRuleOutcomes)) {
      if (!ruleId.trim()) {
        errors.push('expectedRuleOutcomes: rule IDs must be non-empty');
      }
      if (typeof outcome !== 'string' || !VALID_DECISIONS.has(outcome)) {
        errors.push(
          `expectedRuleOutcomes.${ruleId}: outcome must be allow, deny, or manual_review`,
        );
      }
    }
  }

  if (
    candidate.expectedExplanationContains !== undefined &&
    (!Array.isArray(candidate.expectedExplanationContains) ||
      candidate.expectedExplanationContains.some((entry) => typeof entry !== 'string' || !entry.trim()))
  ) {
    errors.push('expectedExplanationContains: must be an array of non-empty strings');
  }
  if (
    candidate.expectedManualReview !== undefined &&
    typeof candidate.expectedManualReview !== 'boolean'
  ) {
    errors.push('expectedManualReview: must be a boolean when provided');
  }
  if (candidate.skip !== undefined && typeof candidate.skip !== 'boolean') {
    errors.push('skip: must be a boolean when provided');
  }
  if (
    candidate.skipReason !== undefined &&
    typeof candidate.skipReason !== 'string'
  ) {
    errors.push('skipReason: must be a string when provided');
  }

  const fixtureValidation = validateEnvelopeFixture(candidate.input);
  for (const error of fixtureValidation.errors) {
    errors.push(`fixture ${error}`);
  }

  return { valid: errors.length === 0, errors };
}

export function validatePolicyVersionRecord(record: unknown): TestCaseValidationResult {
  const errors: string[] = [];

  if (!isRecord(record)) {
    return { valid: false, errors: ['policy record must be a non-null object'] };
  }

  if (!isNonEmptyString(record.policyId)) {
    errors.push('policyId: non-empty string is required');
  }
  if (!isNonEmptyString(record.version)) {
    errors.push('version: non-empty string is required');
  }
  if (!isRecord(record.policy)) {
    errors.push('policy: must be an object');
    return { valid: errors.length === 0, errors };
  }

  const validation = validatePolicy(record.policy);
  if (!validation.valid) {
    errors.push(...validation.errors.map((error) => `policy.${error}`));
  }
  if (isNonEmptyString(record.version) && record.policy.version !== record.version) {
    errors.push(
      `version mismatch: record version "${String(record.version)}" does not match policy version "${String(record.policy.version)}"`,
    );
  }

  return { valid: errors.length === 0, errors };
}

export function validatePolicyVersionRecords(
  records: PolicyVersionRecord[],
): TestCaseValidationResult {
  const errors: string[] = [];
  const seen = new Set<string>();

  records.forEach((record, index) => {
    const validation = validatePolicyVersionRecord(record);
    if (!validation.valid) {
      errors.push(...validation.errors.map((error) => `policies[${index}].${error}`));
    }
    if (isNonEmptyString(record.policyId) && isNonEmptyString(record.version)) {
      const key = `${record.policyId}@${record.version}`;
      if (seen.has(key)) {
        errors.push(`policies[${index}]: duplicate policy version "${key}"`);
      }
      seen.add(key);
    }
  });

  return { valid: errors.length === 0, errors };
}
