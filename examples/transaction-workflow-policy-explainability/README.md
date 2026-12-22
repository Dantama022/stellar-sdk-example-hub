# Transaction Workflow Policy Evaluation and Decision Explainability Engine

**Issue:** ISSUE-491  
**Complexity:** High  
**Estimated Effort:** 5-7 hours

## Overview

Demonstrates evaluating Stellar transaction workflows against configurable application policies and producing clear, explainable decision reports. Applications need to enforce business rules, security requirements, and operational limits before authorizing transaction execution.

## Key Concepts

### Policy-Based Evaluation

**Policies** are collections of rules that evaluate transaction context against expected conditions. Each rule produces a clear pass/fail result with explanation.

### Rule Types

**Supported operators:**
- Equality: `equals`, `not_equals`
- Comparison: `greater_than`, `less_than`, `greater_or_equal`, `less_or_equal`
- String: `contains`, `not_contains`, `matches_regex`
- Set: `in`, `not_in`
- Existence: `exists`, `not_exists`

### Decision Explainability

Every evaluation produces:
- **Expected condition**: What the rule requires
- **Observed value**: What was actually found
- **Outcome**: PASSED, FAILED, INDETERMINATE
- **Explanation**: Why the decision was made

### Blocking vs. Non-Blocking Rules

**Blocking rules** prevent approval when failed (e.g., exceeding payment limits)  
**Non-blocking rules** trigger review when failed (e.g., missing recommended fields)

## Important Distinctions

**Application-Level Policy Only:**
- Policies are business/operational rules
- They do NOT replace Stellar protocol validation
- They do NOT replace transaction signatures
- They operate before submission to network

**Missing Data Handling:**
- Missing inputs produce INDETERMINATE outcomes
- NOT automatic approval or rejection
- Requires explicit handling or default policies

## Architecture

```
┌────────────────────────────────────┐
│   Policy Evaluation Engine         │
├────────────────────────────────────┤
│  PolicyValidator  ← Validate defs  │
│  RuleEngine       ← Evaluate rules │
│  PolicyEvaluator  ← Aggregate      │
│  Explainer        ← Generate text  │
└────────────────────────────────────┘
         ↓
  ┌──────────────┐
  │ PolicyStore  │
  │ (Versioned)  │
  └──────────────┘
```

## Usage

### Run the Demonstration

```bash
npx ts-node examples/transaction-workflow-policy-explainability/index.ts
```

Shows:
1. Policy definition and validation
2. Transaction that passes all policies
3. Transaction rejected by blocking rule
4. Transaction with missing data (indeterminate)
5. Complete explanations for each scenario

### Integration Example

```typescript
import { PolicyEvaluator, PolicyDefinition, TransactionContext } from './index';

const evaluator = new PolicyEvaluator();

// Define policy
const policy: PolicyDefinition = {
  policyId: 'payment-limits',
  version: '1.0',
  name: 'Payment Limits',
  description: 'Enforce payment amount limits',
  applicableTo: ['payment'],
  priority: 100,
  rules: [
    {
      ruleId: 'max-amount',
      description: 'Amount must not exceed 10,000',
      field: 'amount',
      operator: 'less_or_equal',
      expectedValue: 10000,
      blocking: true,
    },
  ],
};

// Evaluate transaction
const context: TransactionContext = {
  network: 'Public Global Stellar Network ; September 2015',
  sourceAccount: 'GABC...',
  amount: 5000,
  operationType: 'payment',
};

const result = evaluator.evaluatePolicy(policy, context);

console.log(`Decision: ${result.decision}`);
console.log(`Explanation: ${result.explanation}`);

for (const ruleResult of result.ruleResults) {
  console.log(`${ruleResult.description}: ${ruleResult.outcome}`);
  console.log(`  Expected: ${ruleResult.expectedCondition}`);
  console.log(`  Observed: ${ruleResult.observedValue}`);
}
```

## Testing

Test coverage includes:
- Policy schema validation
- Rule evaluation for all operators
- Numeric, string, and set comparisons
- Missing field handling
- Blocking vs. non-blocking rules
- Policy precedence and conflicts
- Explanation completeness

Run tests:
```bash
npm test examples/transaction-workflow-policy-explainability
```

## Limitations

**Not a Complete Compliance System:**
- Example shows policy evaluation patterns
- Does not embed legal/regulatory guarantees
- Requires domain-specific policy definitions

**Rule Language:**
- Uses restricted, validated operators
- Does NOT execute arbitrary JavaScript
- Safety over flexibility

**Application-Level Only:**
- Does not affect Stellar network validation
- Does not replace transaction authorization
- Must reconcile with actual ledger outcomes

## Example Policies

### Payment Limits
```typescript
{
  ruleId: 'max-amount',
  description: 'Payment must not exceed daily limit',
  field: 'amount',
  operator: 'less_or_equal',
  expectedValue: 50000,
  blocking: true
}
```

### Network Validation
```typescript
{
  ruleId: 'network-check',
  description: 'Must use production network',
  field: 'network',
  operator: 'equals',
  expectedValue: 'Public Global Stellar Network ; September 2015',
  blocking: true
}
```

### Destination Allowlist
```typescript
{
  ruleId: 'destination-allowed',
  description: 'Destination must be in approved list',
  field: 'destinationAccount',
  operator: 'in',
  expectedValue: ['GABC...', 'GDEF...', 'GHIJ...'],
  blocking: true
}
```

## Related Examples

- **transaction-workflow-quorum**: Multi-worker approval
- **transaction-workflow-consensus**: Conflict resolution
- **transaction-policy-engine**: Related policy patterns

## License

MIT
