/**
 * Transaction Workflow Consensus Decision and Conflict Resolution (ISSUE-490)
 *
 * Demonstrates how distributed workers independently evaluate workflows,
 * detect conflicts, and reach consensus decisions with configurable resolution policies.
 *
 * Run: npx ts-node examples/transaction-workflow-consensus/index.ts
 */

import { randomUUID } from 'crypto';
import {
  ConsensusSession,
  ConsensusStore,
  EvaluationRequest,
  WorkerEvaluation,
  EvaluationOutcome,
  ConsensusDecision,
  ResolutionStrategy,
  DecisionAggregation,
  ConflictDetection,
  ConsensusEvaluationResult,
} from './types';

export * from './types';

// In-memory storage
class InMemoryConsensusStore implements ConsensusStore {
  private sessions = new Map<string, ConsensusSession>();
  private requestIndex = new Map<string, string>();

  async save(session: ConsensusSession): Promise<void> {
    this.sessions.set(session.sessionId, { ...session, evaluations: [...session.evaluations] });
    this.requestIndex.set(session.request.requestId, session.sessionId);
  }

  async load(sessionId: string): Promise<ConsensusSession | null> {
    const session = this.sessions.get(sessionId);
    return session ? { ...session, evaluations: [...session.evaluations] } : null;
  }

  async loadByRequest(requestId: string): Promise<ConsensusSession | null> {
    const sessionId = this.requestIndex.get(requestId);
    return sessionId ? this.load(sessionId) : null;
  }

  async addEvaluation(sessionId: string, evaluation: WorkerEvaluation): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);
    session.evaluations.push({ ...evaluation });
    this.sessions.set(sessionId, session);
  }

  async updateDecision(sessionId: string, decision: ConsensusDecision, decidedAt: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);
    session.decision = decision;
    session.decidedAt = decidedAt;
    this.sessions.set(sessionId, session);
  }

  async listAll(): Promise<ConsensusSession[]> {
    return Array.from(this.sessions.values()).map((s) => ({
      ...s,
      evaluations: [...s.evaluations],
    }));
  }

  clear(): void {
    this.sessions.clear();
    this.requestIndex.clear();
  }
}

// Consensus evaluator
class ConsensusEvaluator {
  constructor(private readonly store: ConsensusStore) {}

  async evaluate(sessionId: string): Promise<ConsensusEvaluationResult> {
    const session = await this.store.load(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);

    const aggregation = this.aggregateDecisions(session.evaluations);
    const conflict = this.detectConflicts(session);
    const thresholdMet = aggregation.agreementPercentage >= session.agreementThreshold;
    const participationSufficient = session.evaluations.length >= session.request.requiredParticipants;

    let decision: ConsensusDecision;
    let explanation: string;
    let requiresManualReview = false;

    if (conflict.hasConflict) {
      decision = 'CONFLICTED';
      explanation = conflict.explanation;
      requiresManualReview = true;
    } else if (!participationSufficient) {
      decision = 'INSUFFICIENT_RESPONSES';
      explanation = `Only ${session.evaluations.length}/${session.request.requiredParticipants} workers responded`;
    } else if (aggregation.primaryOutcome === 'REJECT') {
      decision = 'REJECTED';
      explanation = `Consensus reached: REJECTED (${aggregation.rejections}/${aggregation.total} workers)`;
    } else if (thresholdMet && aggregation.primaryOutcome === 'APPROVE') {
      decision = 'AGREED';
      explanation = `Consensus reached: AGREED (${aggregation.approvals}/${aggregation.total} workers, ${(aggregation.agreementPercentage * 100).toFixed(0)}% agreement)`;
    } else {
      decision = 'REQUIRES_REVIEW';
      explanation = `Insufficient agreement: ${(aggregation.agreementPercentage * 100).toFixed(0)}% (threshold: ${(session.agreementThreshold * 100).toFixed(0)}%)`;
      requiresManualReview = true;
    }

    return {
      sessionId,
      decision,
      aggregation,
      conflict,
      thresholdMet,
      participationSufficient,
      explanation,
      requiresManualReview,
    };
  }

  private aggregateDecisions(evaluations: WorkerEvaluation[]): DecisionAggregation {
    const counts = { approvals: 0, rejections: 0, abstentions: 0, inconclusive: 0 };

    for (const eval of evaluations) {
      switch (eval.outcome) {
        case 'APPROVE':
          counts.approvals++;
          break;
        case 'REJECT':
          counts.rejections++;
          break;
        case 'ABSTAIN':
          counts.abstentions++;
          break;
        case 'INCONCLUSIVE':
          counts.inconclusive++;
          break;
      }
    }

    const total = evaluations.length;
    const primaryVotes = counts.approvals + counts.rejections;
    const agreementPercentage =
      primaryVotes > 0 ? Math.max(counts.approvals, counts.rejections) / primaryVotes : 0;

    let primaryOutcome: EvaluationOutcome | undefined;
    if (counts.approvals > counts.rejections) primaryOutcome = 'APPROVE';
    else if (counts.rejections > counts.approvals) primaryOutcome = 'REJECT';

    return {
      total,
      ...counts,
      agreementPercentage,
      primaryOutcome,
    };
  }

  private detectConflicts(session: ConsensusSession): ConflictDetection {
    const { evaluations } = session;
    const fingerprints = new Set(evaluations.map((e) => e.transactionFingerprint));
    const policyVersions = new Set(evaluations.map((e) => e.policyVersion));

    if (fingerprints.size > 1) {
      return {
        hasConflict: true,
        conflictType: 'fingerprint_mismatch',
        conflictingEvaluations: evaluations,
        explanation: `Evaluations use different transaction fingerprints (${fingerprints.size} unique)`,
      };
    }

    if (policyVersions.size > 1) {
      return {
        hasConflict: true,
        conflictType: 'policy_version_mismatch',
        conflictingEvaluations: evaluations,
        explanation: `Evaluations use different policy versions (${policyVersions.size} unique)`,
      };
    }

    const approvals = evaluations.filter((e) => e.outcome === 'APPROVE').length;
    const rejections = evaluations.filter((e) => e.outcome === 'REJECT').length;

    if (approvals > 0 && rejections > 0) {
      return {
        hasConflict: true,
        conflictType: 'approval_rejection_split',
        conflictingEvaluations: evaluations,
        explanation: `Split decision: ${approvals} approval(s), ${rejections} rejection(s)`,
      };
    }

    return {
      hasConflict: false,
      conflictingEvaluations: [],
      explanation: 'No conflicts detected',
    };
  }
}

async function demonstrateConsensus(): Promise<void> {
  console.log('=== Transaction Workflow Consensus Decision Demo ===\n');

  const store = new InMemoryConsensusStore();
  const evaluator = new ConsensusEvaluator(store);

  // Scenario 1: Agreement
  console.log('Scenario 1: Workers reach agreement\n');

  const request1: EvaluationRequest = {
    requestId: 'req-001',
    workflowId: 'payment-001',
    actionId: 'submit-tx',
    transactionFingerprint: 'sha256:abc123',
    policyVersion: 'v1.0',
    deadline: new Date(Date.now() + 60000).toISOString(),
    requiredParticipants: 3,
  };

  const session1: ConsensusSession = {
    sessionId: randomUUID(),
    request: request1,
    evaluations: [],
    agreementThreshold: 0.67, // 2/3
    resolutionStrategy: 'require_supermajority',
    decision: 'INSUFFICIENT_RESPONSES',
    createdAt: new Date().toISOString(),
    expiresAt: request1.deadline,
  };

  await store.save(session1);

  // Add evaluations
  await store.addEvaluation(session1.sessionId, {
    evaluationId: randomUUID(),
    workerId: 'worker-1',
    requestId: request1.requestId,
    outcome: 'APPROVE',
    policyVersion: 'v1.0',
    transactionFingerprint: 'sha256:abc123',
    timestamp: new Date().toISOString(),
    reasoning: 'All validation checks passed',
  });

  await store.addEvaluation(session1.sessionId, {
    evaluationId: randomUUID(),
    workerId: 'worker-2',
    requestId: request1.requestId,
    outcome: 'APPROVE',
    policyVersion: 'v1.0',
    transactionFingerprint: 'sha256:abc123',
    timestamp: new Date().toISOString(),
    reasoning: 'Transaction within acceptable limits',
  });

  await store.addEvaluation(session1.sessionId, {
    evaluationId: randomUUID(),
    workerId: 'worker-3',
    requestId: request1.requestId,
    outcome: 'APPROVE',
    policyVersion: 'v1.0',
    transactionFingerprint: 'sha256:abc123',
    timestamp: new Date().toISOString(),
    reasoning: 'Risk assessment: low',
  });

  const result1 = await evaluator.evaluate(session1.sessionId);
  console.log(`Decision: ${result1.decision}`);
  console.log(`Approvals: ${result1.aggregation.approvals}/${result1.aggregation.total}`);
  console.log(`Agreement: ${(result1.aggregation.agreementPercentage * 100).toFixed(0)}%`);
  console.log(`Conflict: ${result1.conflict.hasConflict}`);
  console.log(`Explanation: ${result1.explanation}\n`);

  // Scenario 2: Conflict
  console.log('Scenario 2: Workers have conflicting evaluations\n');

  const request2: EvaluationRequest = {
    requestId: 'req-002',
    workflowId: 'payment-002',
    actionId: 'submit-tx',
    transactionFingerprint: 'sha256:def456',
    policyVersion: 'v1.0',
    deadline: new Date(Date.now() + 60000).toISOString(),
    requiredParticipants: 3,
  };

  const session2: ConsensusSession = {
    sessionId: randomUUID(),
    request: request2,
    evaluations: [],
    agreementThreshold: 0.67,
    resolutionStrategy: 'require_supermajority',
    decision: 'INSUFFICIENT_RESPONSES',
    createdAt: new Date().toISOString(),
    expiresAt: request2.deadline,
  };

  await store.save(session2);

  await store.addEvaluation(session2.sessionId, {
    evaluationId: randomUUID(),
    workerId: 'worker-1',
    requestId: request2.requestId,
    outcome: 'APPROVE',
    policyVersion: 'v1.0',
    transactionFingerprint: 'sha256:def456',
    timestamp: new Date().toISOString(),
    reasoning: 'Transaction appears valid',
  });

  await store.addEvaluation(session2.sessionId, {
    evaluationId: randomUUID(),
    workerId: 'worker-2',
    requestId: request2.requestId,
    outcome: 'REJECT',
    policyVersion: 'v1.0',
    transactionFingerprint: 'sha256:def456',
    timestamp: new Date().toISOString(),
    reasoning: 'Unusual transaction pattern detected',
  });

  await store.addEvaluation(session2.sessionId, {
    evaluationId: randomUUID(),
    workerId: 'worker-3',
    requestId: request2.requestId,
    outcome: 'APPROVE',
    policyVersion: 'v1.0',
    transactionFingerprint: 'sha256:def456',
    timestamp: new Date().toISOString(),
    reasoning: 'Within policy limits',
  });

  const result2 = await evaluator.evaluate(session2.sessionId);
  console.log(`Decision: ${result2.decision}`);
  console.log(`Approvals: ${result2.aggregation.approvals}`);
  console.log(`Rejections: ${result2.aggregation.rejections}`);
  console.log(`Conflict: ${result2.conflict.hasConflict} (${result2.conflict.conflictType})`);
  console.log(`Explanation: ${result2.explanation}`);
  console.log(`Requires manual review: ${result2.requiresManualReview}\n`);

  console.log('=== Demo Complete ===\n');
  console.log('Key Takeaways:');
  console.log('  1. Workers independently evaluate the same workflow action');
  console.log('  2. Conflicts are detected when evaluations disagree');
  console.log('  3. Configurable agreement thresholds determine consensus');
  console.log('  4. Transaction fingerprint mismatches are detected');
  console.log('  5. Policy version mismatches trigger conflict detection');
  console.log('  6. Unresolved conflicts escalate to manual review');
  console.log('  7. Consensus is application-level, not Stellar protocol');
}

if (require.main === module) {
  demonstrateConsensus().catch((error) => {
    console.error('Demo failed:', error);
    process.exit(1);
  });
}
