import { createDeterministicClock } from '../../workflow-distributed-locking';
import {
  buildIdempotencyDiagnosticsReport,
  formatIdempotencyDiagnosticsJson,
} from '../diagnostics';
import { ClassifiedOperationError } from '../execution-coordinator';
import { DistributedIdempotencyManager } from '../idempotency-manager';
import { InMemoryIdempotencyStore } from '../idempotency-store';
import { MockStellarSubmissionReconciler } from '../submission-reconciler';

describe('ISSUE-480 Concurrency, Retries, Reconciliation & Fault Safety', () => {
  test('reuses completed result, rejects conflicting fingerprint, and prevents concurrent duplicate runs', async () => {
    const clock = createDeterministicClock(10_000);
    const store = new InMemoryIdempotencyStore(clock);
    const manager = new DistributedIdempotencyManager(store);

    let executionCount = 0;
    const baseReq = {
      workflowId: 'wf-conc',
      operationId: 'op-charge',
      scope: 'workflow' as const,
      payload: { amount: '100', asset: 'USDC' },
    };

    const [r1, r2, r3] = await Promise.all([
      manager.execute({ ...baseReq, workerId: 'w1' }, async () => {
        executionCount += 1;
        return { receipt: 'rcpt-1' };
      }),
      manager.execute({ ...baseReq, workerId: 'w2' }, async () => {
        executionCount += 1;
        return { receipt: 'rcpt-2' };
      }),
      manager.execute({ ...baseReq, workerId: 'w3' }, async () => {
        executionCount += 1;
        return { receipt: 'rcpt-3' };
      }),
    ]);

    expect(executionCount).toBe(1);
    expect([r1, r2, r3].some((r) => r.kind === 'completed' && !r.reused)).toBe(true);

    // Subsequent identical request returns stored result.
    const reuse = await manager.execute(
      { ...baseReq, workerId: 'w4' },
      async () => {
        executionCount += 1;
        return { receipt: 'should-not-run' };
      },
    );
    expect(reuse.kind).toBe('completed');
    expect(reuse.reused).toBe(true);
    expect(executionCount).toBe(1);

    // Conflicting request with same explicit key rejected.
    const conflict = await manager.execute(
      {
        ...baseReq,
        idempotencyKey: r1.idempotencyKey,
        workerId: 'w5',
        payload: { amount: '999', asset: 'USDC' },
      },
      async () => ({ receipt: 'bad' }),
    );
    expect(conflict.kind).toBe('key_conflict');
    expect(conflict.allowAutomaticResubmission).toBe(false);
  });

  test('enforces retry limits on retryable failures and recovers abandoned processing safely', async () => {
    const clock = createDeterministicClock(20_000);
    const store = new InMemoryIdempotencyStore(clock);
    const manager = new DistributedIdempotencyManager(store, {
      retryPolicy: {
        maxAttempts: 2,
        retryableFailureCodes: ['temporary_dependency_error'],
        baseBackoffMs: 100,
        maxBackoffMs: 1_000,
        abandonedProcessingGraceMs: 2_000,
        escalateUnknownToManualReviewAfterReconciles: 2,
      },
    });

    const req = {
      workflowId: 'wf-retry',
      operationId: 'op-sync',
      scope: 'event' as const,
      workerId: 'w1',
      payload: { eventSeq: 7 },
    };

    const fail1 = await manager.execute(req, async () => {
      throw new ClassifiedOperationError('temporary_dependency_error', 'boom-1', true);
    });
    expect(fail1.kind).toBe('retryable_failure');

    const fail2 = await manager.execute(req, async () => {
      throw new ClassifiedOperationError('temporary_dependency_error', 'boom-2', true);
    });
    expect(fail2.attemptCount).toBe(2);

    // Third attempt blocked by maxAttempts -> manual_review_required.
    const third = await manager.execute(req, async () => ({ ok: true }));
    expect(third.kind).toBe('manual_review_required');

    // Abandoned processing with prepared tx MUST recover to outcome_unknown (not pending).
    const txHash = '0xabandoned-tx-1';
    const txReq = {
      workflowId: 'wf-aband',
      operationId: 'submit-tx',
      scope: 'transaction_submission' as const,
      workerId: 'w1',
      processingLeaseMs: 5_000,
      payload: { amt: '5' },
    };
    store.setFaultInjection({ getMode: 'none' });
    // Simulate a worker preparing tx then crashing before submit returns.
    const key = (
      await manager.executeTransaction(txReq, {
        prepare: async () => ({ txHash, protocol: 'horizon', network: 'testnet' }),
        submit: async () => ({
          outcome: 'accepted_pending_confirmation',
          txHash,
          detail: 'awaiting ledger close',
        }),
      })
    ).idempotencyKey;

    clock.advanceMs(10_000);
    const recov = await manager.recoverAbandoned(key, 'watchdog');
    expect(recov.recovered).toBe(true);
    expect(recov.record?.status).toBe('outcome_unknown');
  });

  test('blocks automatic resubmission on ambiguous outcome and resolves via reconciliation', async () => {
    const clock = createDeterministicClock(30_000);
    const store = new InMemoryIdempotencyStore(clock);
    const reconciler = new MockStellarSubmissionReconciler('soroban_rpc');
    const manager = new DistributedIdempotencyManager(store, {
      reconciler,
      retryPolicy: {
        maxAttempts: 3,
        retryableFailureCodes: ['tx_bad_seq_retryable'],
        baseBackoffMs: 500,
        maxBackoffMs: 5_000,
        abandonedProcessingGraceMs: 5_000,
        escalateUnknownToManualReviewAfterReconciles: 2,
      },
    });

    let submitCalls = 0;
    const txHash = '0xambiguous-soroban-001';
    const req = {
      workflowId: 'wf-soroban',
      operationId: 'invoke-contract',
      scope: 'transaction_submission' as const,
      workerId: 'w1',
      protocol: 'soroban_rpc' as const,
      network: 'testnet' as const,
      payload: { contractId: 'C...DEMO', fn: 'transfer' },
    };

    const amb = await manager.executeTransaction(req, {
      prepare: async () => ({
        txHash,
        protocol: 'soroban_rpc',
        network: 'testnet',
      }),
      submit: async (p) => {
        submitCalls += 1;
        return {
          outcome: 'timeout_or_ambiguous',
          txHash: p.txHash,
          detail: 'Connection reset before response',
        };
      },
    });
    expect(amb.kind).toBe('outcome_unknown');
    expect(amb.allowAutomaticResubmission).toBe(false);
    expect(submitCalls).toBe(1);

    // Retry attempt MUST NOT invoke prepare or submit again.
    const blocked = await manager.executeTransaction(req, {
      prepare: async () => ({ txHash: '0xdup', protocol: 'soroban_rpc', network: 'testnet' }),
      submit: async (p) => {
        submitCalls += 1;
        return { outcome: 'confirmed', txHash: p.txHash, ledger: 1 };
      },
    });
    expect(blocked.kind).toBe('outcome_unknown');
    expect(blocked.requiresReconciliation).toBe(true);
    expect(submitCalls).toBe(1);

    // First reconciliation returns not_found -> still outcome_unknown (never proves failure).
    const r1 = await manager.reconcile(amb.idempotencyKey, 'cron');
    expect(r1.status).toBe('outcome_unknown');
    expect(r1.allowAutomaticResubmission).toBe(false);

    // Second reconciliation confirms on ledger -> completed.
    reconciler.setLookupResponse(txHash, 'testnet', {
      status: 'confirmed',
      txHash,
      ledger: 99_100,
    });
    const r2 = await manager.reconcile(amb.idempotencyKey, 'cron');
    expect(r2.status).toBe('completed');
    expect(r2.submissionState).toBe('confirmed');

    // Diagnostics report outputs clean JSON with expected counters.
    const report = await buildIdempotencyDiagnosticsReport('dim-test', store);
    const parsed = JSON.parse(formatIdempotencyDiagnosticsJson(report));
    expect(parsed.metrics.duplicateExecutionsPrevented).toBe(1);
    expect(parsed.metrics.recoveryAttempts).toBe(2);
    expect(parsed.statusCounts.completed).toBe(1);
  });

  test('handles interrupted persistence without assuming failure or auto-retrying', async () => {
    const clock = createDeterministicClock(40_000);
    const store = new InMemoryIdempotencyStore(clock);
    const manager = new DistributedIdempotencyManager(store);

    // Fail createIfAbsent with storage_uncertain.
    store.setFaultInjection({ createMode: 'storage_uncertain', remainingFailures: 1 });
    const uncertainCreate = await manager.execute(
      {
        workflowId: 'wf-persist',
        operationId: 'op-1',
        scope: 'workflow',
        workerId: 'w1',
        payload: { x: 1 },
      },
      async () => ({ done: true }),
    );
    expect(uncertainCreate.kind).toBe('outcome_unknown');
    expect(uncertainCreate.allowAutomaticResubmission).toBe(false);
    expect(store.getMetrics().uncertainStorageResponses).toBe(1);
  });
});