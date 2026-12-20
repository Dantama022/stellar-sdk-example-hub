import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_RETRY_POLICY,
  FileSubmissionStore,
  InMemorySubmissionStore,
  TransactionSubmissionManager,
  classifyHorizonError,
  classifySorobanError,
  computeBackoffDelayMs,
  computeEnvelopeHash,
  run,
} from '../src/examples/323-submission-retry-idempotency-manager';

function buildSignedEnvelope(source: Keypair, seq: string, passphrase = Networks.TESTNET): string {
  const tx = new TransactionBuilder(new Account(source.publicKey(), seq), {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: '5.0000000',
      }),
    )
    .setTimeout(300)
    .build();
  tx.sign(source);
  return tx.toXDR();
}

describe('323-submission-retry-idempotency-manager (ISSUE-453)', () => {
  const noopSleep = async () => undefined;

  it('tracks successful submission by hash and suppresses duplicate local submission jobs', async () => {
    const source = Keypair.random();
    const xdr = buildSignedEnvelope(source, '10');
    const store = new InMemorySubmissionStore();
    let submitCalls = 0;

    const manager = new TransactionSubmissionManager({
      store,
      sleep: noopSleep,
      adapter: {
        endpoint: 'https://horizon-testnet.stellar.org',
        submitEnvelope: async (env) => {
          submitCalls += 1;
          return { ok: true, hash: computeEnvelopeHash(env, Networks.TESTNET), ledger: 1234 };
        },
        lookupByHash: async () => ({ status: 'confirmed', ledger: 1234 }),
      },
    });

    const first = await manager.submit(xdr, 'testnet', Networks.TESTNET);
    expect(first.duplicate).toBe(false);
    expect(first.record.status).toBe('CONFIRMED');
    expect(first.record.ledger).toBe(1234);

    const second = await manager.submit(xdr, 'testnet', Networks.TESTNET);
    expect(second.duplicate).toBe(true);
    expect(submitCalls).toBe(1);
  });

  it('isolates identical transaction hashes across different networks', () => {
    const source = Keypair.random();
    const xdr = buildSignedEnvelope(source, '11', Networks.TESTNET);
    const store = new InMemorySubmissionStore();
    const manager = new TransactionSubmissionManager({
      store,
      sleep: noopSleep,
      adapter: {
        endpoint: 'https://example.invalid',
        submitEnvelope: async () => ({ ok: true, hash: 'h' }),
        lookupByHash: async () => ({ status: 'not_found' }),
      },
    });

    const netA = manager.register(xdr, 'testnet-a', Networks.TESTNET);
    const netB = manager.register(xdr, 'testnet-b', Networks.TESTNET);
    expect(netA.duplicate).toBe(false);
    expect(netB.duplicate).toBe(false);
    expect(netA.record.idempotencyKey).not.toBe(netB.record.idempotencyKey);
  });

  it('retries transient 503/429 failures with exponential backoff while preserving the exact signed envelope', async () => {
    const source = Keypair.random();
    const xdr = buildSignedEnvelope(source, '20');
    const submittedEnvelopes: string[] = [];
    const delays: number[] = [];

    const manager = new TransactionSubmissionManager({
      store: new InMemorySubmissionStore(),
      policy: { maxAttempts: 4, baseDelayMs: 250, maxDelayMs: 2000, backoffFactor: 2 },
      sleep: async (ms) => {
        delays.push(ms);
      },
      adapter: {
        endpoint: 'https://horizon-testnet.stellar.org',
        submitEnvelope: async (env) => {
          submittedEnvelopes.push(env);
          if (submittedEnvelopes.length === 1) {
            return {
              ok: false,
              error: classifyHorizonError({ status: 503, message: 'Unavailable' }),
            };
          }
          if (submittedEnvelopes.length === 2) {
            return {
              ok: false,
              error: classifyHorizonError({
                status: 429,
                retryAfterMs: 1200,
                message: 'Rate limited',
              }),
            };
          }
          return { ok: true, hash: computeEnvelopeHash(env, Networks.TESTNET), ledger: 2000 };
        },
        lookupByHash: async () => ({ status: 'not_found' }),
      },
    });

    const result = await manager.submit(xdr, 'testnet', Networks.TESTNET);
    expect(result.record.status).toBe('CONFIRMED');
    expect(result.record.attempts).toBe(3);
    expect(submittedEnvelopes).toEqual([xdr, xdr, xdr]);
    expect(delays).toEqual([250, 1200]);

    // Verify exponential backoff cap calculation directly
    expect(computeBackoffDelayMs(1, DEFAULT_RETRY_POLICY)).toBe(500);
    expect(computeBackoffDelayMs(2, DEFAULT_RETRY_POLICY)).toBe(1000);
    expect(computeBackoffDelayMs(10, DEFAULT_RETRY_POLICY)).toBe(DEFAULT_RETRY_POLICY.maxDelayMs);
  });

  it('does not retry definitive transaction rejections and marks tx_too_late as EXPIRED', async () => {
    const source = Keypair.random();
    let calls = 0;

    const badSeqMgr = new TransactionSubmissionManager({
      store: new InMemorySubmissionStore(),
      sleep: noopSleep,
      adapter: {
        endpoint: 'https://horizon-testnet.stellar.org',
        submitEnvelope: async () => {
          calls += 1;
          return {
            ok: false,
            error: classifyHorizonError({
              status: 400,
              resultCodes: { transaction: 'tx_bad_seq' },
              message: 'bad seq',
            }),
          };
        },
        lookupByHash: async () => ({ status: 'not_found' }),
      },
    });

    const badSeq = await badSeqMgr.submit(
      buildSignedEnvelope(source, '30'),
      'testnet',
      Networks.TESTNET,
    );
    expect(badSeq.record.status).toBe('FAILED');
    expect(calls).toBe(1);

    const expiredMgr = new TransactionSubmissionManager({
      store: new InMemorySubmissionStore(),
      sleep: noopSleep,
      adapter: {
        endpoint: 'https://horizon-testnet.stellar.org',
        submitEnvelope: async () => ({
          ok: false,
          error: classifyHorizonError({
            status: 400,
            resultCodes: { transaction: 'tx_too_late' },
            message: 'expired',
          }),
        }),
        lookupByHash: async () => ({ status: 'not_found' }),
      },
    });

    const expired = await expiredMgr.submit(
      buildSignedEnvelope(source, '31'),
      'testnet',
      Networks.TESTNET,
    );
    expect(expired.record.status).toBe('EXPIRED');
  });

  it('triggers hash-based reconciliation on timeout/ambiguous outcomes and escalates unresolved cases to UNKNOWN', async () => {
    const source = Keypair.random();
    const xdr = buildSignedEnvelope(source, '40');
    const store = new InMemorySubmissionStore();
    let lookupCalls = 0;

    const manager = new TransactionSubmissionManager({
      store,
      policy: { maxReconciliationAttempts: 2 },
      sleep: noopSleep,
      adapter: {
        endpoint: 'https://horizon-testnet.stellar.org',
        submitEnvelope: async () => ({
          ok: false,
          error: classifyHorizonError({ code: 'ETIMEDOUT', message: 'timed out' }),
        }),
        lookupByHash: async () => {
          lookupCalls += 1;
          return { status: 'not_found' };
        },
      },
    });

    const first = await manager.submit(xdr, 'testnet', Networks.TESTNET);
    expect(first.record.status).toBe('PENDING_RECONCILIATION');
    expect(lookupCalls).toBe(1);

    // Second lookup still not found -> reaches maxReconciliationAttempts -> UNKNOWN for manual review
    const second = await manager.reconcile(first.record.idempotencyKey);
    expect(second.status).toBe('UNKNOWN');
    expect(lookupCalls).toBe(2);
  });

  it('deduplicates concurrent workers and prevents silent CAS overwrites', async () => {
    const source = Keypair.random();
    const xdr = buildSignedEnvelope(source, '50');
    const store = new InMemorySubmissionStore();
    let releaseSubmit!: () => void;
    const submitGate = new Promise<void>((resolve) => {
      releaseSubmit = resolve;
    });
    let submitCalls = 0;

    const manager = new TransactionSubmissionManager({
      store,
      sleep: noopSleep,
      adapter: {
        endpoint: 'https://horizon-testnet.stellar.org',
        submitEnvelope: async (env) => {
          submitCalls += 1;
          await submitGate;
          return { ok: true, hash: computeEnvelopeHash(env, Networks.TESTNET), ledger: 999 };
        },
        lookupByHash: async () => ({ status: 'confirmed', ledger: 999 }),
      },
    });

    const p1 = manager.submit(xdr, 'testnet', Networks.TESTNET);
    const p2 = manager.submit(xdr, 'testnet', Networks.TESTNET);
    releaseSubmit();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(submitCalls).toBe(1);
    expect(r1.record.status).toBe('CONFIRMED');
    expect(r2.record.status).toBe('CONFIRMED');
    expect(r2.duplicate).toBe(true);

    // Stale CAS version is rejected
    const staleSwap = store.compareAndSwap(r1.record.idempotencyKey, 1, {
      ...r1.record,
      status: 'FAILED',
      version: 2,
    });
    expect(staleSwap).toBe(false);
  });

  it('persists and recovers ambiguous submissions across simulated process restarts via FileSubmissionStore', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'submission-store-'));
    const storePath = path.join(tmpDir, 'submissions.json');
    try {
      const source = Keypair.random();
      const xdr = buildSignedEnvelope(source, '60');

      const mgrBefore = new TransactionSubmissionManager({
        store: new FileSubmissionStore(storePath),
        sleep: noopSleep,
        adapter: {
          endpoint: 'https://soroban-testnet.stellar.org',
          submitEnvelope: async () => ({
            ok: false,
            error: classifySorobanError({ code: 'ECONNRESET', message: 'reset by peer' }),
          }),
          lookupByHash: async () => ({ status: 'not_found' }),
        },
      });

      const before = await mgrBefore.submit(xdr, 'testnet', Networks.TESTNET);
      expect(before.record.status).toBe('PENDING_RECONCILIATION');

      // New manager instance after restart reads persisted state and reconciles confirmation
      const mgrAfter = new TransactionSubmissionManager({
        store: new FileSubmissionStore(storePath),
        sleep: noopSleep,
        adapter: {
          endpoint: 'https://soroban-testnet.stellar.org',
          submitEnvelope: async () => {
            throw new Error('Should not blindly resubmit after restart');
          },
          lookupByHash: async () => ({ status: 'confirmed', ledger: 7777 }),
        },
      });

      const recovered = await mgrAfter.submit(xdr, 'testnet', Networks.TESTNET);
      expect(recovered.duplicate).toBe(true);
      expect(recovered.record.status).toBe('CONFIRMED');
      expect(recovered.record.ledger).toBe(7777);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('classifies Soroban RPC responses accurately and runs CLI demo cleanly', async () => {
    expect(classifySorobanError({ status: 'TRY_AGAIN_LATER' }).retryable).toBe(true);
    expect(classifySorobanError({ status: 'ERROR', code: 'BAD_AUTH' }).category).toBe(
      'definitive_rejection',
    );
    expect(classifySorobanError({ status: 'PENDING' }).requiresReconciliation).toBe(true);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await run({ json: true });
      const parsed = JSON.parse(String(logSpy.mock.calls[0][0]));
      expect(parsed.scenarios.successfulSubmission.status).toBe('CONFIRMED');
      expect(parsed.scenarios.duplicateLocalSubmission.duplicate).toBe(true);
      expect(parsed.scenarios.timeoutAndRestartReconciliation.statusAfterRestartReconcile).toBe(
        'CONFIRMED',
      );
      expect(parsed.scenarios.definitiveRejectionNoRetry.attempts).toBe(1);
    } finally {
      logSpy.mockRestore();
    }

    const catalogText = fs.readFileSync(path.join(__dirname, '../src/runner/catalog.ts'), 'utf8');
    expect(catalogText).toContain('323-submission-retry-idempotency-manager');
  });
});
