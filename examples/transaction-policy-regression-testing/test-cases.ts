import { FIXTURES } from './fixtures';
import { TREASURY_POLICY_ID } from './policies';
import { PolicyOutcome, PolicyTestCase } from './types';

const ALLOWED_EXPECTATIONS: Record<string, PolicyOutcome> = {
  'network-testnet': 'allow',
  'source-allowlist': 'allow',
  'destination-allowlist': 'allow',
  'asset-allowlist': 'allow',
  'max-payment-native': 'allow',
  'max-fee': 'allow',
  'permitted-operations': 'allow',
  'auth-threshold': 'allow',
};

function expectedRules(overrides: Record<string, PolicyOutcome>): Record<string, PolicyOutcome> {
  return { ...ALLOWED_EXPECTATIONS, ...overrides };
}

function baselineCase(
  fixtureId: keyof typeof FIXTURES,
  category: PolicyTestCase['category'],
  expectedDecision: PolicyOutcome,
  expectedRuleOutcomes: Record<string, PolicyOutcome>,
  expectedExplanationContains: string[],
  extra: Partial<PolicyTestCase> = {},
): PolicyTestCase {
  const fixture = FIXTURES[fixtureId];
  return {
    id: `v1-${fixtureId}`,
    description: fixture.description,
    category,
    policyId: TREASURY_POLICY_ID,
    policyVersion: '1.0.0',
    input: fixture.input,
    expectedDecision,
    expectedRuleOutcomes,
    expectedExplanationContains,
    expectedManualReview: expectedDecision === 'manual_review',
    ...extra,
  };
}

function v2Case(
  fixtureId: keyof typeof FIXTURES,
  category: PolicyTestCase['category'],
  expectedDecision: PolicyOutcome,
  expectedRuleOutcomes: Record<string, PolicyOutcome>,
  expectedExplanationContains: string[],
  extra: Partial<PolicyTestCase> = {},
): PolicyTestCase {
  return {
    ...baselineCase(
      fixtureId,
      category,
      expectedDecision,
      expectedRuleOutcomes,
      expectedExplanationContains,
      extra,
    ),
    id: `v2-${fixtureId}`,
    policyVersion: '2.0.0',
  };
}

const ALLOW_EXPLANATION = ['All enforced policy rules passed.'];

export function createBaselineTestCases(): PolicyTestCase[] {
  return [
    baselineCase(
      'valid-native-payment',
      'positive',
      'allow',
      expectedRules({}),
      ALLOW_EXPLANATION,
    ),
    baselineCase(
      'valid-usdc-payment',
      'positive',
      'allow',
      expectedRules({}),
      ALLOW_EXPLANATION,
    ),
    baselineCase(
      'valid-account-creation',
      'positive',
      'allow',
      expectedRules({}),
      ALLOW_EXPLANATION,
    ),
    baselineCase(
      'amount-below-limit',
      'boundary',
      'allow',
      expectedRules({}),
      ALLOW_EXPLANATION,
    ),
    baselineCase(
      'amount-at-limit',
      'boundary',
      'allow',
      expectedRules({}),
      ALLOW_EXPLANATION,
    ),
    baselineCase(
      'amount-above-limit',
      'boundary',
      'deny',
      expectedRules({ 'max-payment-native': 'deny' }),
      ['Denied by rule(s): max-payment-native.'],
    ),
    baselineCase(
      'unapproved-destination',
      'negative',
      'deny',
      expectedRules({ 'destination-allowlist': 'deny' }),
      ['Denied by rule(s): destination-allowlist.'],
    ),
    baselineCase(
      'restricted-asset',
      'negative',
      'deny',
      expectedRules({ 'asset-allowlist': 'deny' }),
      ['Denied by rule(s): asset-allowlist.'],
    ),
    baselineCase(
      'unsupported-operation',
      'negative',
      'deny',
      expectedRules({ 'permitted-operations': 'deny' }),
      ['Denied by rule(s): permitted-operations.'],
    ),
    baselineCase(
      'soroban-invocation',
      'negative',
      'deny',
      expectedRules({ 'permitted-operations': 'deny' }),
      ['Denied by rule(s): permitted-operations.'],
    ),
    baselineCase(
      'insufficient-authorization',
      'negative',
      'manual_review',
      expectedRules({ 'auth-threshold': 'manual_review' }),
      ['Manual review required by rule(s): auth-threshold.'],
      { expectedManualReview: true },
    ),
  ];
}

export function createV2TestCases(): PolicyTestCase[] {
  return [
    v2Case('valid-native-payment', 'positive', 'allow', expectedRules({}), ALLOW_EXPLANATION),
    v2Case('valid-usdc-payment', 'positive', 'allow', expectedRules({}), ALLOW_EXPLANATION),
    v2Case('valid-account-creation', 'positive', 'allow', expectedRules({}), ALLOW_EXPLANATION),
    v2Case('amount-below-limit', 'boundary', 'allow', expectedRules({}), ALLOW_EXPLANATION),
    v2Case('amount-at-limit', 'boundary', 'allow', expectedRules({}), ALLOW_EXPLANATION),
    v2Case(
      'amount-above-limit',
      'boundary',
      'deny',
      expectedRules({ 'max-payment-native': 'deny' }),
      ['Denied by rule(s): max-payment-native.'],
    ),
    v2Case(
      'unapproved-destination',
      'negative',
      'deny',
      expectedRules({ 'destination-allowlist': 'deny' }),
      ['Denied by rule(s): destination-allowlist.'],
    ),
    v2Case(
      'restricted-asset',
      'regression',
      'allow',
      expectedRules({}),
      ALLOW_EXPLANATION,
    ),
    v2Case(
      'unsupported-operation',
      'negative',
      'deny',
      expectedRules({ 'permitted-operations': 'deny' }),
      ['Denied by rule(s): permitted-operations.'],
    ),
    v2Case(
      'soroban-invocation',
      'negative',
      'deny',
      expectedRules({ 'permitted-operations': 'deny' }),
      ['Denied by rule(s): permitted-operations.'],
    ),
    v2Case(
      'insufficient-authorization',
      'negative',
      'manual_review',
      expectedRules({ 'auth-threshold': 'manual_review' }),
      ['Manual review required by rule(s): auth-threshold.'],
      { expectedManualReview: true },
    ),
  ];
}
