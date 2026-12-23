import { createDeterministicClock } from '../../workflow-distributed-locking';
import {
  generateIdempotencyKey,
  validateIdempotencyKey,
} from '../idempotency-key';
import { createPendingIdempotencyRecord } from '../idempotency-record';
import { InMemoryIdempotencyStore } from '../idempotency-store';
import {
  computeRequestFingerprint,
  redactSensitiveValue,
} from '../request-fingerprint';

describe('ISSUE-480 Keys, Fingerprinting & Retention Store', () => {
  test('generates stable keys and rejects malformed or secret-bearing keys', () => {
    const k1 = generateIdempotencyKey({
      scope: 'transaction_submission',
      workflowId: 'wf-123',
      operationId: 'pay-vendor',
    });
    const k2 = generateIdempotencyKey({
      scope: 'transaction_submission',
      workflowId: 'wf-123',
      operationId: 'pay-vendor',
    });
    expect(k1).toBe(k2);
    expect(validateIdempotencyKey(k1).valid).toBe(true);

    // Different scope produces different key.
    const kEvent = generateIdempotencyKey({
      scope: 'event',
      workflowId: 'wf-123',
      operationId: 'pay-vendor',
    });
    expect(kEvent).not.toBe(k1);

    // Secret-like Stellar seed rejected.
    const fakeSeed = `S${'A'.repeat(55)}`;
    expect(validateIdempotencyKey(`idem-${fakeSeed}`).valid).toBe(false);
    expect(() =>
      generateIdempotencyKey({
        scope: 'workflow',
        workflowId: 'wf-1',
        operationId: 'secret_export',
      }),
    ).toThrow();
    expect(validateIdempotencyKey('bad key!').valid).toBe(false);
    expect(validateIdempotencyKey('short').valid).toBe(false);
  });

  test('computes deterministic key-order-independent SHA-256 fingerprints excluding secrets', () => {
    const fp1 = computeRequestFingerprint(
      { b: 2, a: ' hello ', secretKey: 'S1111' },
      { scope: 'workflow', workflowId: 'w', operationId: 'o' },
    );
    const fp2 = computeRequestFingerprint(
      { a: 'hello', b: 2, secretKey: 'S9999' },
      { scope: 'workflow', workflowId: 'w', operationId: 'o' },
    );
    expect(fp1.fingerprint).toBe(fp2.fingerprint);
    expect(fp1.excludedSensitiveFields).toContain('secretKey');

    const fpChanged = computeRequestFingerprint(
      { a: 'hello', b: 3 },
      { scope: 'workflow', workflowId: 'w', operationId: 'o' },
    );
    expect(fpChanged.fingerprint).not.toBe(fp1.fingerprint);

    const redacted = redactSensitiveValue({
      amount: '10',
      privateKey: 'super-secret',
    }) as Record<string, unknown>;
    expect(redacted.privateKey).toBe('[REDACTED]');
    expect(redacted.amount).toBe('10');
  });

  test('enforces atomic createIfAbsent and protects unresolved records from expiration cleanup', async () => {
    const clock = createDeterministicClock(1_000);
    const store = new InMemoryIdempotencyStore(clock);

    const completedRec = createPendingIdempotencyRecord({
      idempotencyKey: 'idem:workflow:w1:done:12345678',
      workflowId: 'w1',
      operationId: 'done',
      scope: 'workflow',
      requestFingerprint: 'fp-1',
      fingerprintedFields: ['a'],
      nowMs: 1_000,
      retentionMs: 5_000,
    });
    const inserted = await store.createIfAbsent(completedRec);
    expect(inserted.status).toBe('committed');

    // Duplicate createIfAbsent returns conflict.
    const dupInsert = await store.createIfAbsent(completedRec);
    expect(dupInsert.status).toBe('conflict');

    // Mark first record completed so it is eligible for expiry deletion.
    await store.compareAndSet(completedRec.idempotencyKey, 1, {
      ...completedRec,
      status: 'completed',
      version: 2,
    });

    // Insert an outcome_unknown record with same short retention.
    const unknownRec = createPendingIdempotencyRecord({
      idempotencyKey: 'idem:txsub:w2:unk:12345678',
      workflowId: 'w2',
      operationId: 'unk',
      scope: 'transaction_submission',
      requestFingerprint: 'fp-2',
      fingerprintedFields: ['a'],
      nowMs: 1_000,
      retentionMs: 5_000,
    });
    await store.createIfAbsent({
      ...unknownRec,
      status: 'outcome_unknown',
    });

    clock.advanceMs(10_000);
    const cleanup = await store.cleanupExpired();
    expect(cleanup.deletedKeys).toEqual([completedRec.idempotencyKey]);
    expect(cleanup.protectedUnresolvedKeys).toEqual([unknownRec.idempotencyKey]);
    expect(store.getMetrics().unresolvedProtectedFromExpiry).toBe(1);
  });
});