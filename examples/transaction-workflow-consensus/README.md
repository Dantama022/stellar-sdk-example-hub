# Transaction Workflow Consensus Decision and Conflict Resolution Engine

**Issue:** ISSUE-490  
**Complexity:** High  
**Estimated Effort:** 5-7 hours

## Overview

Demonstrates how distributed application workers independently evaluate Stellar transaction workflows and resolve conflicting execution decisions through application-level consensus coordination.

## Key Concepts

### Independent Evaluation

Multiple workers evaluate the same workflow action independently, potentially observing different states or applying different validation logic. This example coordinates their responses into a unified decision.

### Conflict Detection

Conflicts arise when:
- Some workers approve while others reject
- Workers evaluate different transaction payloads
- Workers use incompatible policy versions
- Evaluations are based on stale data

### Resolution Strategies

- **Unanimous**: All workers must agree
- **Supermajority**: 2/3 or more must agree
- **Majority**: >50% must agree
- **Threshold**: Configurable percentage
- **Escalate**: Unresolved conflicts require manual review

## Important Distinctions

**NOT Stellar Consensus Protocol (SCP):**
- This is application-level decision coordination
- It does NOT implement Stellar network consensus
- It does NOT affect ledger validation
- It operates entirely outside the Stellar protocol

**Application vs. Protocol:**
- Consensus here means worker agreement
- It does NOT replace transaction signatures
- It does NOT affect network validation
- Always reconcile with actual Stellar ledger outcomes

## Architecture

```
┌────────────────────────────────────┐
│   Consensus Coordination Engine    │
├────────────────────────────────────┤
│  EvaluationManager  ← Collect      │
│  ConflictDetector   ← Compare      │
│  DecisionAggregator ← Count        │
│  ResolutionEngine   ← Decide       │
└────────────────────────────────────┘
```

## Usage

### Run the Demonstration

```bash
npx ts-node examples/transaction-workflow-consensus/index.ts
```

Shows:
1. Workers reaching agreement (unanimous approval)
2. Conflicting evaluations (approval/rejection split)
3. Conflict detection and explanation
4. Manual review escalation

### Integration Example

```typescript
import { ConsensusEvaluator } from './index';

const evaluator = new ConsensusEvaluator(store);

// Workers submit independent evaluations
await store.addEvaluation(sessionId, {
  workerId: 'worker-1',
  outcome: 'APPROVE',
  policyVersion: 'v1.0',
  transactionFingerprint: 'sha256:...',
  reasoning: 'All checks passed',
});

// Evaluate consensus
const result = await evaluator.evaluate(sessionId);

if (result.decision === 'AGREED') {
  // Proceed with workflow
} else if (result.requiresManualReview) {
  // Escalate to human review
}
```

## Testing

- Agreement scenarios (unanimous, majority)
- Conflict scenarios (split decisions)
- Fingerprint mismatch detection
- Policy version conflict detection
- Insufficient participation handling
- Threshold calculations

## Limitations

**Not a Byzantine Fault Tolerant System:**
- Assumes workers are honest but may disagree
- No protection against malicious workers
- Requires secure worker identity management

**Application-Level Only:**
- Does not affect Stellar network
- Does not replace transaction authorization
- Always verify with Stellar ledger

## Related Examples

- **transaction-workflow-quorum**: Multi-worker approval
- **transaction-workflow-policy-explainability**: Decision reasoning
- **transaction-workflow-recovery**: Transaction reconciliation

## License

MIT
