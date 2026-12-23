/**
 * Transaction Workflow Quorum and Worker Coordination Demonstration (ISSUE-489)
 *
 * Demonstrates how multiple independent workers coordinate decisions before executing
 * sensitive Stellar transaction workflows through application-level quorum coordination.
 *
 * Run: npx ts-node examples/transaction-workflow-quorum/index.ts
 */

import { InMemoryWorkerRegistry, checkWorkerEligibility } from './worker-registry';
import { QuorumManager, InMemoryQuorumStore } from './quorum-manager';
import { QuorumEvaluator } from './quorum-evaluator';
import { WorkerRegistration, QuorumConfig } from './types';

export * from './types';
export * from './worker-registry';
export * from './quorum-manager';
export * from './quorum-evaluator';

async function demonstrateQuorumCoordination(): Promise<void> {
  console.log('=== Transaction Workflow Quorum Coordination Demo ===\n');

  // Initialize components
  const workerRegistry = new InMemoryWorkerRegistry();
  const quorumStore = new InMemoryQuorumStore();
  const quorumManager = new QuorumManager(quorumStore);
  const evaluator = new QuorumEvaluator(quorumStore);

  // Step 1: Register workers
  console.log('Step 1: Register workers\n');

  const workers: WorkerRegistration[] = [
    {
      workerId: 'worker-1',
      role: 'validator',
      identityRef: 'cert-001',
      status: 'active',
      registeredAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    },
    {
      workerId: 'worker-2',
      role: 'validator',
      identityRef: 'cert-002',
      status: 'active',
      registeredAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    },
    {
      workerId: 'worker-3',
      role: 'validator',
      identityRef: 'cert-003',
      status: 'active',
      registeredAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    },
    {
      workerId: 'worker-4',
      role: 'auditor',
      identityRef: 'cert-004',
      status: 'active',
      registeredAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    },
  ];

  for (const worker of workers) {
    await workerRegistry.register(worker);
    console.log(`✓ Registered ${worker.workerId} (role: ${worker.role})`);
  }
  console.log();

  // Step 2: Create quorum session for a payment workflow
  console.log('Step 2: Create quorum session for payment workflow\n');

  const workflowId = 'payment-high-value-001';
  const actionId = 'submit-transaction';
  const txFingerprint = 'sha256:abc123...'; // Hash of transaction payload

  const config: QuorumConfig = {
    workflowId,
    requiredApprovals: 2, // Need 2 approvals
    minParticipation: 2, // At least 2 must participate (approve or reject)
    deadline: new Date(Date.now() + 60000).toISOString(), // 1 minute deadline
    rejectionPolicy: 'any_rejection_fails', // Single rejection blocks
    eligibleWorkers: ['worker-1', 'worker-2', 'worker-3'], // Only validators eligible
    allowReplacement: false,
  };

  const sessionResult = await quorumManager.createSession(
    workflowId,
    actionId,
    config,
    txFingerprint
  );

  if (!sessionResult.success) {
    console.error(`✗ Failed to create session: ${sessionResult.reason}`);
    return;
  }

  const session = sessionResult.session!;
  console.log(`✓ Created quorum session ${session.sessionId}`);
  console.log(`  Workflow: ${workflowId}`);
  console.log(`  Required approvals: ${config.requiredApprovals}`);
  console.log(`  Rejection policy: ${config.rejectionPolicy}`);
  console.log(`  Deadline: ${config.deadline}\n`);

  // Step 3: Check worker eligibility
  console.log('Step 3: Check worker eligibility\n');

  const worker4Eligibility = await checkWorkerEligibility(
    workerRegistry,
    'worker-4',
    config.eligibleWorkers,
    config.eligibleRoles
  );

  console.log(`Worker-4 (auditor) eligible: ${worker4Eligibility.eligible}`);
  if (!worker4Eligibility.eligible) {
    console.log(`  Reason: ${worker4Eligibility.reason}\n`);
  }

  // Step 4: Collect approvals
  console.log('Step 4: Collect worker responses\n');

  // Worker 1 approves
  const response1 = await quorumManager.submitResponse(
    session.sessionId,
    'worker-1',
    'APPROVED',
    'Transaction validated successfully',
    ['balance-check-passed', 'signature-valid']
  );

  if (response1.valid) {
    console.log('✓ Worker-1 submitted approval');
  }

  // Evaluate after first response
  let evaluation = await evaluator.evaluate(session.sessionId);
  console.log(`  Current status: ${evaluation.decision}`);
  console.log(`  Approvals: ${evaluation.approvals}/${config.requiredApprovals}`);
  console.log(`  Explanation: ${evaluation.explanation}\n`);

  // Worker 2 approves
  const response2 = await quorumManager.submitResponse(
    session.sessionId,
    'worker-2',
    'APPROVED',
    'All validation checks passed'
  );

  if (response2.valid) {
    console.log('✓ Worker-2 submitted approval');
  }

  // Evaluate after second response
  evaluation = await evaluator.updateSessionDecision(session.sessionId);
  console.log(`  Current status: ${evaluation.decision}`);
  console.log(`  Approvals: ${evaluation.approvals}/${config.requiredApprovals}`);
  console.log(`  Explanation: ${evaluation.explanation}\n`);

  if (evaluation.decision === 'QUORUM_REACHED') {
    console.log('✓✓ QUORUM REACHED ✓✓\n');
  }

  // Step 5: Demonstrate rejection scenario
  console.log('Step 5: Demonstrate rejection scenario\n');

  const rejectionWorkflowId = 'payment-suspicious-002';
  const rejectionActionId = 'submit-transaction';

  const rejectionSessionResult = await quorumManager.createSession(
    rejectionWorkflowId,
    rejectionActionId,
    {
      ...config,
      workflowId: rejectionWorkflowId,
      deadline: new Date(Date.now() + 60000).toISOString(),
    },
    'sha256:def456...'
  );

  if (rejectionSessionResult.success) {
    const rejectionSession = rejectionSessionResult.session!;
    console.log(`✓ Created rejection test session ${rejectionSession.sessionId}\n`);

    // Worker 1 approves
    await quorumManager.submitResponse(
      rejectionSession.sessionId,
      'worker-1',
      'APPROVED',
      'Validation passed'
    );
    console.log('✓ Worker-1 approved');

    // Worker 2 rejects
    await quorumManager.submitResponse(
      rejectionSession.sessionId,
      'worker-2',
      'REJECTED',
      'Suspicious transaction pattern detected',
      ['high-risk-destination', 'unusual-amount']
    );
    console.log('✓ Worker-2 rejected\n');

    // Evaluate
    const rejectionEvaluation = await evaluator.updateSessionDecision(rejectionSession.sessionId);
    console.log(`  Decision: ${rejectionEvaluation.decision}`);
    console.log(`  Approvals: ${rejectionEvaluation.approvals}`);
    console.log(`  Rejections: ${rejectionEvaluation.rejections}`);
    console.log(`  Explanation: ${rejectionEvaluation.explanation}\n`);
  }

  // Step 6: Demonstrate timeout scenario
  console.log('Step 6: Demonstrate timeout scenario\n');

  const timeoutWorkflowId = 'payment-timeout-003';
  const timeoutActionId = 'submit-transaction';

  const timeoutSessionResult = await quorumManager.createSession(
    timeoutWorkflowId,
    timeoutActionId,
    {
      ...config,
      workflowId: timeoutWorkflowId,
      deadline: new Date(Date.now() - 1000).toISOString(), // Already expired
    },
    'sha256:ghi789...'
  );

  if (timeoutSessionResult.success) {
    const timeoutSession = timeoutSessionResult.session!;
    console.log(`✓ Created timeout test session ${timeoutSession.sessionId}`);

    // Try to submit response after deadline
    const lateResponse = await quorumManager.submitResponse(
      timeoutSession.sessionId,
      'worker-1',
      'APPROVED'
    );

    if (!lateResponse.valid) {
      console.log(`✗ Late response rejected: ${lateResponse.reason}\n`);
    }

    // Mark as expired
    await quorumStore.updateDecision(
      timeoutSession.sessionId,
      'QUORUM_EXPIRED',
      new Date().toISOString()
    );

    const timeoutEvaluation = await evaluator.evaluate(timeoutSession.sessionId);
    console.log(`  Decision: ${timeoutEvaluation.decision}`);
    console.log(`  Explanation: ${timeoutEvaluation.explanation}\n`);
  }

  console.log('=== Demo Complete ===\n');
  console.log('Key Takeaways:');
  console.log('  1. Only eligible workers can participate in quorum decisions');
  console.log('  2. Configurable approval thresholds and participation requirements');
  console.log('  3. Rejection policies can block quorum with any rejection or threshold');
  console.log('  4. Response deadlines prevent indefinite waiting');
  console.log('  5. Duplicate responses are detected and handled');
  console.log('  6. Approvals are bound to transaction payload fingerprints');
  console.log('  7. Quorum is application-level coordination, NOT Stellar multisig');
  console.log('  8. Quorum approval does NOT replace transaction signatures');
}

if (require.main === module) {
  demonstrateQuorumCoordination().catch((error) => {
    console.error('Demo failed:', error);
    process.exit(1);
  });
}
