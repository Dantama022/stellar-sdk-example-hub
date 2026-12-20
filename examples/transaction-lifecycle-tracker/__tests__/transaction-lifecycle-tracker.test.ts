import {
  assertSimulationValidForEnvelope,
  DuplicateSubmissionError,
  InvalidLifecycleTransitionError,
  LifecycleAuditRecorder,
  monitorTransactionConfirmation,
  recordSimulationResult,
  StaleSimulationError,
  SubmissionTracker,
} from '../index';

describe('transaction-lifecycle-tracker', () => {
  it('enforces valid state transitions and rejects invalid jumps', () => {
    const audit = new LifecycleAuditRecorder('fp-1');
    expect(() => audit.transition('confirmed', 'test')).toThrow(InvalidLifecycleTransitionError);

    audit.transition('preflight_pending', 'tester');
    audit.transition('preflight_passed', 'tester');
    audit.transition('awaiting_approval', 'tester');
    audit.transition('awaiting_signatures', 'tester');
    audit.transition('ready_for_submission', 'tester');
    audit.transition('submitted', 'tester');
    audit.transition('confirmed', 'tester');

    expect(audit.getState()).toBe('confirmed');
    expect(audit.getHistory()).toHaveLength(7);
  });

  it('rejects stale simulation results after envelope fingerprint changes', () => {
    const sim = recordSimulationResult('fp-original', 'passed', {
      minResourceFeeStroops: '1000',
    });
    expect(() => assertSimulationValidForEnvelope(sim, 'fp-original')).not.toThrow();
    expect(() => assertSimulationValidForEnvelope(sim, 'fp-modified')).toThrow(
      StaleSimulationError,
    );
  });

  it('blocks duplicate submission attempts', () => {
    const tracker = new SubmissionTracker();
    tracker.recordAttempt({
      idempotencyKey: 'key-1',
      status: 'accepted',
      retryable: false,
      transactionHash: 'abc123',
      networkResponseSummary: 'accepted',
    });
    expect(() =>
      tracker.recordAttempt({
        idempotencyKey: 'key-2',
        status: 'accepted',
        retryable: false,
        networkResponseSummary: 'dup',
      }),
    ).toThrow(DuplicateSubmissionError);
  });

  it('recovers from temporary lookup errors during confirmation monitoring', async () => {
    let calls = 0;
    const outcome = await monitorTransactionConfirmation(async () => {
      calls += 1;
      if (calls === 1) {
        return { kind: 'lookup_error', errorMessage: 'temporary 503' };
      }
      return { kind: 'confirmed', ledger: 99999 };
    }, { maxAttempts: 3 });

    expect(outcome.status).toBe('confirmed');
    expect(outcome.ledger).toBe(99999);
    expect(calls).toBe(2);
  });
});
