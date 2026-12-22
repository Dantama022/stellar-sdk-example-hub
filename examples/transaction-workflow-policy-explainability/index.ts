/**
 * Transaction Workflow Policy Evaluation and Decision Explainability (ISSUE-491)
 *
 * Demonstrates evaluating Stellar transaction workflows against configurable policies
 * and producing clear, explainable decision reports.
 *
 * Run: npx ts-node examples/transaction-workflow-policy-explainability/index.ts
 */

import {
  PolicyDefinition,
  Rule,
  RuleEvaluationResult,
  PolicyEvaluationResult,
  TransactionContext,
  PolicyDecision,
  RuleOutcome,
  Operator,
  PolicyStore,
  CombinedEvaluationResult,
  PolicyConflict,
  PolicyValidationResult,
} from './types';

export * from './types';

// Rule evaluation engine
class RuleEngine {
  evaluateRule(rule: Rule, context: TransactionContext): RuleEvaluationResult {
    const observedValue = this.getFieldValue(rule.field, context);
    const expectedCondition = this.formatCondition(rule);

    // Check if field exists
    if (observedValue === undefined && !['exists', 'not_exists'].includes(rule.operator)) {
      return {
        ruleId: rule.ruleId,
        description: rule.description,
        outcome: 'INDETERMINATE',
        expectedCondition,
        observedValue,
        expectedValue: rule.expectedValue,
        failureReason: `Field '${rule.field}' not found in context`,
        blocking: rule.blocking,
      };
    }

    const passed = this.evaluateOperator(rule.operator, observedValue, rule.expectedValue);

    return {
      ruleId: rule.ruleId,
      description: rule.description,
      outcome: passed ? 'PASSED' : 'FAILED',
      expectedCondition,
      observedValue,
      expectedValue: rule.expectedValue,
      failureReason: passed ? undefined : `Condition not met: ${expectedCondition}`,
      blocking: rule.blocking,
    };
  }

  private getFieldValue(field: string, context: TransactionContext): unknown {
    const parts = field.split('.');
    let value: any = context;

    for (const part of parts) {
      if (value === undefined || value === null) return undefined;
      value = value[part];
    }

    return value;
  }

  private evaluateOperator(operator: Operator, observed: unknown, expected: unknown): boolean {
    switch (operator) {
      case 'equals':
        return observed === expected;

      case 'not_equals':
        return observed !== expected;

      case 'greater_than':
        return typeof observed === 'number' && typeof expected === 'number' && observed > expected;

      case 'less_than':
        return typeof observed === 'number' && typeof expected === 'number' && observed < expected;

      case 'greater_or_equal':
        return typeof observed === 'number' && typeof expected === 'number' && observed >= expected;

      case 'less_or_equal':
        return typeof observed === 'number' && typeof expected === 'number' && observed <= expected;

      case 'contains':
        return typeof observed === 'string' && typeof expected === 'string' && observed.includes(expected);

      case 'not_contains':
        return typeof observed === 'string' && typeof expected === 'string' && !observed.includes(expected);

      case 'in':
        return Array.isArray(expected) && expected.includes(observed);

      case 'not_in':
        return Array.isArray(expected) && !expected.includes(observed);

      case 'exists':
        return observed !== undefined && observed !== null;

      case 'not_exists':
        return observed === undefined || observed === null;

      case 'matches_regex':
        if (typeof observed !== 'string' || typeof expected !== 'string') return false;
        try {
          return new RegExp(expected).test(observed);
        } catch {
          return false;
        }

      default:
        return false;
    }
  }

  private formatCondition(rule: Rule): string {
    const operatorLabels: Record<Operator, string> = {
      equals: '==',
      not_equals: '!=',
      greater_than: '>',
      less_than: '<',
      greater_or_equal: '>=',
      less_or_equal: '<=',
      contains: 'contains',
      not_contains: 'does not contain',
      in: 'in',
      not_in: 'not in',
      exists: 'exists',
      not_exists: 'does not exist',
      matches_regex: 'matches',
    };

    const op = operatorLabels[rule.operator] || rule.operator;
    if (rule.operator === 'exists' || rule.operator === 'not_exists') {
      return `${rule.field} ${op}`;
    }
    return `${rule.field} ${op} ${JSON.stringify(rule.expectedValue)}`;
  }
}

// Policy evaluator
class PolicyEvaluator {
  private ruleEngine = new RuleEngine();

  evaluatePolicy(policy: PolicyDefinition, context: TransactionContext): PolicyEvaluationResult {
    const ruleResults: RuleEvaluationResult[] = [];

    for (const rule of policy.rules) {
      if ('operator' in rule && ['AND', 'OR', 'NOT'].includes(rule.operator)) {
        // Composite rule - simplified for demo
        continue;
      }

      const result = this.ruleEngine.evaluateRule(rule as Rule, context);
      ruleResults.push(result);
    }

    const passedRules = ruleResults.filter((r) => r.outcome === 'PASSED').length;
    const failedRules = ruleResults.filter((r) => r.outcome === 'FAILED').length;
    const blockingFailures = ruleResults.filter((r) => r.outcome === 'FAILED' && r.blocking).length;

    let decision: PolicyDecision;
    let explanation: string;

    if (blockingFailures > 0) {
      decision = 'REJECTED';
      const blockingRules = ruleResults.filter((r) => r.outcome === 'FAILED' && r.blocking);
      explanation = `Policy rejected: ${blockingFailures} blocking rule(s) failed - ${blockingRules.map((r) => r.description).join(', ')}`;
    } else if (failedRules > 0) {
      decision = 'REQUIRES_REVIEW';
      explanation = `Review required: ${failedRules} non-blocking rule(s) failed`;
    } else if (ruleResults.some((r) => r.outcome === 'INDETERMINATE')) {
      decision = 'REQUIRES_REVIEW';
      explanation = 'Review required: Some rules could not be evaluated due to missing data';
    } else {
      decision = 'APPROVED';
      explanation = `Policy approved: All ${passedRules} rule(s) passed`;
    }

    return {
      policyId: policy.policyId,
      version: policy.version,
      decision,
      ruleResults,
      passedRules,
      failedRules,
      blockingFailures,
      explanation,
      evaluatedAt: new Date().toISOString(),
    };
  }

  evaluatePolicies(policies: PolicyDefinition[], context: TransactionContext): CombinedEvaluationResult {
    const policyResults = policies.map((p) => this.evaluatePolicy(p, context));

    // Sort by priority (highest first)
    const sortedResults = [...policyResults].sort((a, b) => {
      const policyA = policies.find((p) => p.policyId === a.policyId)!;
      const policyB = policies.find((p) => p.policyId === b.policyId)!;
      return policyB.priority - policyA.priority;
    });

    // Check for conflicts
    const approvals = sortedResults.filter((r) => r.decision === 'APPROVED');
    const rejections = sortedResults.filter((r) => r.decision === 'REJECTED');
    const conflicts: PolicyConflict[] = [];

    if (approvals.length > 0 && rejections.length > 0) {
      conflicts.push({
        policies: [...approvals.map((r) => r.policyId), ...rejections.map((r) => r.policyId)],
        conflictType: 'approval_rejection',
        explanation: `${rejections.length} policy/policies rejected while ${approvals.length} approved`,
        resolution: 'reject', // Rejections take precedence
      });
    }

    // Determine overall decision
    let decision: PolicyDecision;
    let explanation: string;

    if (rejections.length > 0) {
      decision = 'REJECTED';
      explanation = `Rejected by ${rejections.length} policy/policies (highest priority rejection enforced)`;
    } else if (sortedResults.some((r) => r.decision === 'REQUIRES_REVIEW')) {
      decision = 'REQUIRES_REVIEW';
      explanation = 'Manual review required by one or more policies';
    } else if (sortedResults.every((r) => r.decision === 'APPROVED')) {
      decision = 'APPROVED';
      explanation = `Approved by all ${sortedResults.length} applicable policy/policies`;
    } else {
      decision = 'PENDING';
      explanation = 'Evaluation incomplete';
    }

    return {
      workflowId: context.workflowId || 'unknown',
      actionId: context.actionId || 'unknown',
      decision,
      policyResults: sortedResults,
      conflicts,
      explanation,
      evaluatedAt: new Date().toISOString(),
    };
  }
}

// Policy validator
function validatePolicy(policy: PolicyDefinition): PolicyValidationResult {
  const errors: string[] = [];

  if (!policy.policyId) errors.push('Policy ID is required');
  if (!policy.version) errors.push('Policy version is required');
  if (!policy.rules || policy.rules.length === 0) errors.push('At least one rule is required');

  const ruleIds = new Set<string>();
  for (const rule of policy.rules) {
    if (!rule.ruleId) {
      errors.push('All rules must have a rule ID');
    } else if (ruleIds.has(rule.ruleId)) {
      errors.push(`Duplicate rule ID: ${rule.ruleId}`);
    } else {
      ruleIds.add(rule.ruleId);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

async function demonstratePolicyEvaluation(): Promise<void> {
  console.log('=== Transaction Workflow Policy Explainability Demo ===\n');

  const evaluator = new PolicyEvaluator();

  // Define policies
  const paymentPolicy: PolicyDefinition = {
    policyId: 'payment-limits',
    version: '1.0',
    name: 'Payment Limits Policy',
    description: 'Enforces payment amount and destination limits',
    applicableTo: ['payment'],
    priority: 100,
    rules: [
      {
        ruleId: 'max-amount',
        description: 'Payment amount must not exceed 10,000 XLM',
        field: 'amount',
        operator: 'less_or_equal',
        expectedValue: 10000,
        blocking: true,
        priority: 1,
      },
      {
        ruleId: 'min-amount',
        description: 'Payment amount must be at least 0.01 XLM',
        field: 'amount',
        operator: 'greater_or_equal',
        expectedValue: 0.01,
        blocking: true,
        priority: 2,
      },
      {
        ruleId: 'network-check',
        description: 'Must use production network',
        field: 'network',
        operator: 'equals',
        expectedValue: 'Public Global Stellar Network ; September 2015',
        blocking: false,
        priority: 3,
      },
    ],
  };

  const securityPolicy: PolicyDefinition = {
    policyId: 'security-controls',
    version: '1.0',
    name: 'Security Controls Policy',
    description: 'Enforces security requirements',
    applicableTo: ['payment', 'asset-transfer'],
    priority: 200, // Higher priority
    rules: [
      {
        ruleId: 'memo-required',
        description: 'Transaction memo must exist',
        field: 'memo',
        operator: 'exists',
        expectedValue: undefined,
        blocking: false,
        priority: 1,
      },
      {
        ruleId: 'fee-limit',
        description: 'Transaction fee must not exceed 1 XLM',
        field: 'fee',
        operator: 'less_or_equal',
        expectedValue: 10000000, // 1 XLM in stroops
        blocking: true,
        priority: 2,
      },
    ],
  };

  // Validate policies
  console.log('Step 1: Validate policy definitions\n');
  const paymentValidation = validatePolicy(paymentPolicy);
  console.log(`Payment policy valid: ${paymentValidation.valid}`);
  if (!paymentValidation.valid) {
    console.log(`  Errors: ${paymentValidation.errors.join(', ')}`);
  }

  const securityValidation = validatePolicy(securityPolicy);
  console.log(`Security policy valid: ${securityValidation.valid}\n`);

  // Scenario 1: Approved transaction
  console.log('Scenario 1: Transaction that passes all policies\n');

  const approvedContext: TransactionContext = {
    workflowId: 'payment-001',
    actionId: 'submit-tx',
    network: 'Public Global Stellar Network ; September 2015',
    sourceAccount: 'GABC...',
    destinationAccount: 'GDEF...',
    assetCode: 'XLM',
    amount: 100,
    fee: 100000, // 0.01 XLM
    operationType: 'payment',
    memo: 'Invoice #12345',
  };

  const result1 = evaluator.evaluatePolicies([paymentPolicy, securityPolicy], approvedContext);

  console.log(`Overall Decision: ${result1.decision}`);
  console.log(`Explanation: ${result1.explanation}`);
  console.log(`Conflicts: ${result1.conflicts.length}\n`);

  for (const policyResult of result1.policyResults) {
    console.log(`Policy: ${policyResult.policyId} v${policyResult.version}`);
    console.log(`  Decision: ${policyResult.decision}`);
    console.log(`  Passed: ${policyResult.passedRules}/${policyResult.ruleResults.length}`);
    console.log(`  Failed: ${policyResult.failedRules}`);
    console.log(`  Explanation: ${policyResult.explanation}`);

    for (const ruleResult of policyResult.ruleResults) {
      const icon = ruleResult.outcome === 'PASSED' ? '✓' : '✗';
      console.log(`    ${icon} ${ruleResult.description}`);
      console.log(`      Expected: ${ruleResult.expectedCondition}`);
      console.log(`      Observed: ${JSON.stringify(ruleResult.observedValue)}`);
      if (ruleResult.outcome === 'FAILED') {
        console.log(`      Reason: ${ruleResult.failureReason}`);
      }
    }
    console.log();
  }

  // Scenario 2: Rejected transaction (exceeds limit)
  console.log('Scenario 2: Transaction that violates blocking rule\n');

  const rejectedContext: TransactionContext = {
    workflowId: 'payment-002',
    actionId: 'submit-tx',
    network: 'Public Global Stellar Network ; September 2015',
    sourceAccount: 'GABC...',
    destinationAccount: 'GDEF...',
    assetCode: 'XLM',
    amount: 15000, // Exceeds 10,000 limit
    fee: 100000,
    operationType: 'payment',
    memo: 'Large payment',
  };

  const result2 = evaluator.evaluatePolicies([paymentPolicy, securityPolicy], rejectedContext);

  console.log(`Overall Decision: ${result2.decision}`);
  console.log(`Explanation: ${result2.explanation}\n`);

  for (const policyResult of result2.policyResults) {
    if (policyResult.decision === 'REJECTED') {
      console.log(`Policy ${policyResult.policyId} REJECTED:`);
      console.log(`  ${policyResult.explanation}\n`);

      const failedRules = policyResult.ruleResults.filter((r) => r.outcome === 'FAILED');
      for (const ruleResult of failedRules) {
        console.log(`  ✗ ${ruleResult.description}`);
        console.log(`    Expected: ${ruleResult.expectedCondition}`);
        console.log(`    Observed: ${JSON.stringify(ruleResult.observedValue)}`);
        console.log(`    Blocking: ${ruleResult.blocking ? 'YES' : 'NO'}\n`);
      }
    }
  }

  // Scenario 3: Missing data (indeterminate)
  console.log('Scenario 3: Transaction with missing data\n');

  const incompleteContext: TransactionContext = {
    workflowId: 'payment-003',
    actionId: 'submit-tx',
    network: 'Public Global Stellar Network ; September 2015',
    sourceAccount: 'GABC...',
    destinationAccount: 'GDEF...',
    assetCode: 'XLM',
    // amount missing!
    fee: 100000,
    operationType: 'payment',
  };

  const result3 = evaluator.evaluatePolicies([paymentPolicy, securityPolicy], incompleteContext);

  console.log(`Overall Decision: ${result3.decision}`);
  console.log(`Explanation: ${result3.explanation}\n`);

  for (const policyResult of result3.policyResults) {
    const indeterminate = policyResult.ruleResults.filter((r) => r.outcome === 'INDETERMINATE');
    if (indeterminate.length > 0) {
      console.log(`Policy ${policyResult.policyId}:`);
      for (const ruleResult of indeterminate) {
        console.log(`  ? ${ruleResult.description}`);
        console.log(`    Reason: ${ruleResult.failureReason}\n`);
      }
    }
  }

  console.log('=== Demo Complete ===\n');
  console.log('Key Takeaways:');
  console.log('  1. Policies are evaluated deterministically against transaction context');
  console.log('  2. Each rule produces an explainable result with expected vs. observed');
  console.log('  3. Blocking rules prevent approval when failed');
  console.log('  4. Missing data produces indeterminate outcomes, not automatic approval');
  console.log('  5. Policy conflicts are detected and resolved by precedence');
  console.log('  6. All decisions include full explanations for audit trails');
  console.log('  7. Policy evaluation is application-level, not Stellar protocol');
}

if (require.main === module) {
  demonstratePolicyEvaluation().catch((error) => {
    console.error('Demo failed:', error);
    process.exit(1);
  });
}
