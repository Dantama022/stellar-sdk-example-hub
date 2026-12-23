# Transaction Workflow Distributed Quorum and Worker Coordination Engine

**Issue:** ISSUE-489  
**Complexity:** High  
**Estimated Effort:** 5-7 hours

## Overview

Demonstrates how multiple independent workers coordinate decisions before executing sensitive Stellar transaction workflows. This application-level quorum system collects independent worker responses and evaluates whether configurable approval thresholds are met before allowing workflows to proceed.

## Key Concepts

### Quorum Decision Making

A **quorum** requires a minimum number of approvals from independent workers before authorizing a workflow action. This provides defense-in-depth beyond Stellar's protocol-level signature requirements.

### Worker Coordination

**Workers** are independent processes or services that evaluate workflow requests. Each worker:
- Must be registered and authenticated
- Provides independent approval, rejection, or abstention
- Cannot vote multiple times on the same decision
- Must respond before the configured deadline

### Response Policies

**Rejection policies** determine how rejections affect the final decision:
- `any_rejection_fails`: Single rejection blocks quorum
- `majority_rejection_fails`: More rejections than approvals blocks quorum
- `threshold_rejection_fails`: Specific rejection count blocks quorum

## Important Distinctions

**Quorum is NOT Stellar multisignature:**
- Quorum is application-level workflow approval
- It does NOT replace Stellar transaction signatures
- It does NOT affect Stellar network validation
- It operates before transaction signing/submission

**A successful quorum does NOT:**
- Automatically sign or submit transactions
- Bypass Stellar account signer thresholds
- Guarantee transaction success on the network
- Replace proper transaction authorization

## Architecture

```
┌────────────────────────────────────────┐
│     Quorum Coordination Engine         │
├────────────────────────────────────────┤
│  WorkerRegistry    ← Identity & roles  │
│  QuorumManager     ← Session mgmt      │
│  QuorumEvaluator   ← Threshold logic   │
│  ResponseCollector ← Vote aggregation  │
└────────────────────────────────────────┘
         ↓
  ┌──────────────┐
  │ QuorumStore  │
  │ (Persistent) │
  └──────────────┘
```

## Files

| File | Purpose |
|------|---------|
| `types.ts` | Type definitions for workers, quorum sessions, and responses |
| `worker-registry.ts` | Worker registration and eligibility validation |
| `quorum-manager.ts` | Session creation and response collection |
| `quorum-evaluator.ts` | Threshold evaluation and decision logic |
| `index.ts` | Multi-worker demonstration |

## Usage

### Run the Demonstration

```bash
npx ts-node examples/transaction-workflow-quorum/index.ts
```

The demo shows:
1. Worker registration with roles
2. Quorum session creation
3. Worker eligibility checks
4. Approval collection and threshold evaluation
5. Rejection scenario with policy enforcement
6. Timeout handling
7. Duplicate response detection

### Integration Example

```typescript
import { QuorumManager, QuorumEvaluator } from './quorum-manager';
import { InMemoryQuorumStore } from './quorum-manager';
import { QuorumConfig } from './types';

const store = new InMemoryQuorumStore();
const manager = new QuorumManager(store);
const evaluator = new QuorumEvaluator(store);

// Create quorum session
const config: QuorumConfig = {
  workflowId: 'payment-001',
  requiredApprovals: 2,
  minParticipation: 2,
  deadline: new Date(Date.now() + 60000).toISOString(),
  rejectionPolicy: 'any_rejection_fails',
  eligibleWorkers: ['worker-1', 'worker-2', 'worker-3'],
  allowReplacement: false,
};

const session = await manager.createSession(
  'payment-001',
  'submit-tx',
  config,
  'sha256:...' // Transaction fingerprint
);

// Collect worker responses
await manager.submitResponse(session.session!.sessionId, 'worker-1', 'APPROVED');
await manager.submitResponse(session.session!.sessionId, 'worker-2', 'APPROVED');

// Evaluate quorum
const result = await evaluator.evaluate(session.session!.sessionId);

if (result.decision === 'QUORUM_REACHED') {
  // Proceed with transaction signing and submission
  // Note: Quorum approval does NOT bypass signature requirements
}
```

## Testing

Test coverage includes:
- Worker registration and validation
- Duplicate worker prevention
- Quorum configuration validation
- Approval threshold calculations
- Rejection policy enforcement
- Response deadline handling
- Duplicate and conflicting responses
- Transaction fingerprint binding

Run tests:
```bash
npm test examples/transaction-workflow-quorum
```

## Limitations

**Application-Level Only:**
- Not part of Stellar protocol
- Does not replace transaction signatures
- Requires separate implementation of cryptographic authorization

**Trust Model:**
- Assumes workers follow protocol rules
- Requires secure worker identity management
- No protection against compromised workers colluding

**Network Considerations:**
- In-memory implementation is single-process
- Production needs distributed coordination backend
- Clock synchronization affects deadline accuracy

## Related Examples

- **transaction-workflow-consensus**: Conflict resolution for disagreeing workers
- **transaction-workflow-lease-management**: Resource coordination
- **transaction-workflow-policy-explainability**: Policy-based decision logic

## License

MIT
