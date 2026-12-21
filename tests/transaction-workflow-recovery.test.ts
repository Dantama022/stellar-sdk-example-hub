import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import {
  AuditRecorder,
  CorruptCheckpointError,
  FileCheckpointStore,
  NetworkLookup,
  RetryRefusedError,
  STAGES,
  Stage,
  StageActions,
  WorkflowCheckpoint,
  assertSafeToRun,
  buildReport,
  decideRecovery,
  detectInterruption,
  executeRecovery,
  reconcile,
  reportToJson,
  reportToText,
  validateCheckpoint,
} from '../examples/transaction-workflow-recovery';

const HASH = 'ab'.repeat(32);
const T = '2026-01-01T00:00:00.000Z';

function cp(over: Partial<WorkflowCheckpoint> = {}): WorkflowCheckpoint {
  return {
    version: 1,
    workflowId: 'wf-1',
    networkPassphrase: 'Test SDF Network ; September 2015',
    sourceAccount: 'G' + 'A'.repeat(55),
    txFingerprint: 'fp1',
    txHash: HASH,
    txSequence: '101',
    stages: [],
    submissionAttempts: [],
    updatedAt: T,
    ...over,
  };
}
/** Checkpoint where stages before `stage` are completed and `stage` is started. */
function interruptedAt(
  stage: Stage,
  status: 'started' | 'completed' = 'started',
): WorkflowCheckpoint {
  const idx = STAGES.indexOf(stage);
  const done = STAGES.slice(0, idx).map((s) => ({ stage: s, status: 'completed' as const, at: T }));
  return cp({ stages: [...done, { stage, status, at: T }] });
}
const net = (status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND', seq = '100'): NetworkLookup => ({
  getTransaction: async () => ({ status, ledger: status === 'SUCCESS' ? 5 : undefined }),
  getAccountSequence: async () => seq,
});
const down: NetworkLookup = {
  getTransaction: async () => {
    throw new Error('timeout');
  },
  getAccountSequence: async () => {
    throw new Error('timeout');
  },
};

async function decide(
  c: WorkflowCheckpoint,
  lookup: NetworkLookup,
  extra: { currentFingerprint?: string; now?: number } = {},
) {
  const interruption = detectInterruption(c);
  const reconciliation = await reconcile(c, lookup, extra.now ?? 1000);
  return {
    interruption,
    reconciliation,
    decision: decideRecovery({
      checkpoint: c,
      interruption,
      reconciliation,
      currentFingerprint: extra.currentFingerprint,
    }),
  };
}

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rec-test-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('checkpoint store', () => {
  test('saves atomically and restores after a "restart" (fresh store instance)', async () => {
    const c = interruptedAt('approval');
    await new FileCheckpointStore(dir).save(c);
    expect(await new FileCheckpointStore(dir).load('wf-1')).toEqual(c);
    expect((await fs.readdir(dir)).some((f) => f.endsWith('.tmp'))).toBe(false);
    expect(await new FileCheckpointStore(dir).list()).toEqual(['wf-1']);
  });
  test('absent checkpoint returns undefined; truncated/corrupt/incomplete ones throw', async () => {
    const store = new FileCheckpointStore(dir);
    expect(await store.load('nope')).toBeUndefined();
    await fs.writeFile(path.join(dir, 'trunc.json'), '{"version":1,"workf');
    await expect(store.load('trunc')).rejects.toBeInstanceOf(CorruptCheckpointError);
    await fs.writeFile(
      path.join(dir, 'inc.json'),
      JSON.stringify({ version: 1, workflowId: 'inc' }),
    );
    await expect(store.load('inc')).rejects.toThrow(/missing/);
  });
  test('rejects path-traversal workflow ids', async () => {
    await expect(new FileCheckpointStore(dir).load('../etc/passwd')).rejects.toThrow(
      /Invalid workflowId/,
    );
  });
  test('refuses to persist secret material', async () => {
    const store = new FileCheckpointStore(dir);
    const seed = 'S' + 'A'.repeat(55);
    await expect(
      store.save({ ...cp(), secretKey: seed } as unknown as WorkflowCheckpoint),
    ).rejects.toThrow(CorruptCheckpointError);
    await expect(store.save({ ...cp(), txFingerprint: seed })).rejects.toThrow(/secret seed/);
    expect(await store.list()).toEqual([]);
    expect(validateCheckpoint(cp())).toEqual([]);
  });
});

describe('interruption detection at every stage', () => {
  test.each(STAGES.map((s) => [s]))('%s started but not completed', (stage) => {
    const i = detectInterruption(interruptedAt(stage));
    expect(i.interrupted).toBe(true);
    expect(i.stage).toBe(stage);
    expect(i.kind).toBe(
      ['signing', 'submission', 'confirmation'].includes(stage)
        ? 'result_unpersisted_possible'
        : 'incomplete_stage',
    );
  });
  test('completed stage with no next stage is between_stages; last stage completed is not interrupted', () => {
    expect(detectInterruption(interruptedAt('validation', 'completed'))).toMatchObject({
      kind: 'between_stages',
      stage: 'simulation',
    });
    expect(detectInterruption(interruptedAt('confirmation', 'completed')).interrupted).toBe(false);
    expect(detectInterruption(cp())).toMatchObject({ interrupted: true, stage: 'preparation' });
    expect(detectInterruption(cp({ finalStatus: 'confirmed' })).interrupted).toBe(false);
  });
});

describe('reconciliation', () => {
  test('lookup failure is uncertainty, never failure', async () => {
    const r = await reconcile(interruptedAt('submission'), down, 1000);
    expect(r.status).toBe('unavailable');
  });
  test('detects confirmed, failed, not found, no hash', async () => {
    expect((await reconcile(interruptedAt('submission'), net('SUCCESS'), 1000)).status).toBe(
      'confirmed',
    );
    expect((await reconcile(interruptedAt('submission'), net('FAILED'), 1000)).status).toBe(
      'failed_on_network',
    );
    expect((await reconcile(interruptedAt('submission'), net('NOT_FOUND'), 1000)).status).toBe(
      'not_found',
    );
    expect((await reconcile(cp({ txHash: undefined }), net('NOT_FOUND'), 1000)).status).toBe(
      'no_hash',
    );
  });
  test('detects sequence conflict and expiry', async () => {
    const r = await reconcile(
      cp({ txSequence: '101', timeBounds: { minTime: 0, maxTime: 500 } }),
      net('NOT_FOUND', '101'),
      1000,
    );
    expect(r).toMatchObject({ sequenceConflict: true, expired: true });
    expect(
      (await reconcile(cp({ timeBounds: { minTime: 0, maxTime: 0 } }), net('NOT_FOUND'), 1e12))
        .expired,
    ).toBe(false);
  });
});

describe('recovery decisions', () => {
  test('already confirmed before the checkpoint was persisted -> workflow_completed', async () => {
    const { decision } = await decide(interruptedAt('submission'), net('SUCCESS'));
    expect(decision.decision).toBe('workflow_completed');
    expect(decision.evidence.length).toBeGreaterThan(0);
  });
  test('uncertain submission is NOT treated as failure and is not resubmitted', async () => {
    const c = {
      ...interruptedAt('submission'),
      submissionAttempts: [{ attemptId: 'a', txHash: HASH, at: T, outcome: 'unknown' as const }],
    };
    const { decision } = await decide(c, net('NOT_FOUND'));
    expect(decision.decision).toBe('await_network_confirmation');
    expect(decision.safeToAutomate).toBe(true);
    expect((await decide(c, down)).decision.decision).toBe('await_network_confirmation');
  });
  test('submission interrupted without a persisted hash needs manual intervention', async () => {
    const c = interruptedAt('submission');
    delete c.txHash;
    expect((await decide(c, net('NOT_FOUND'))).decision.decision).toBe(
      'require_manual_intervention',
    );
  });
  test('failed on network, expired, or sequence consumed -> resubmission review', async () => {
    expect((await decide(interruptedAt('submission'), net('FAILED'))).decision.decision).toBe(
      'require_resubmission_review',
    );
    const expired = interruptedAt('submission');
    expired.timeBounds = { minTime: 0, maxTime: 10 };
    expect((await decide(expired, net('NOT_FOUND'), { now: 1000 })).decision.decision).toBe(
      'require_resubmission_review',
    );
    expect(
      (await decide(interruptedAt('confirmation'), net('NOT_FOUND', '999'))).decision.decision,
    ).toBe('require_resubmission_review');
  });
  test('idempotent stages retry safely; signing/approval need authorization', async () => {
    for (const stage of ['preparation', 'validation', 'simulation'] as Stage[]) {
      const { decision } = await decide(interruptedAt(stage), net('NOT_FOUND'));
      expect(decision).toMatchObject({
        decision: 'retry_safe_operation',
        stage,
        safeToAutomate: true,
        requiresAuthorization: false,
      });
    }
    for (const stage of ['approval', 'signing'] as Stage[]) {
      const { decision } = await decide(interruptedAt(stage), net('NOT_FOUND'));
      expect(decision).toMatchObject({
        decision: 'resume_stage',
        stage,
        requiresAuthorization: true,
        safeToAutomate: false,
      });
    }
  });
  test('between stages resumes the next stage', async () => {
    const { decision } = await decide(interruptedAt('simulation', 'completed'), net('NOT_FOUND'));
    expect(decision).toMatchObject({
      decision: 'resume_stage',
      stage: 'approval',
      requiresAuthorization: true,
    });
  });
  test('changed fingerprint forces fresh validation, or review if a submission may exist', async () => {
    const early = await decide(interruptedAt('approval'), net('NOT_FOUND'), {
      currentFingerprint: 'fp2',
    });
    expect(early.decision).toMatchObject({
      decision: 'resume_stage',
      stage: 'validation',
      requiresFreshValidation: true,
    });
    const late = await decide(interruptedAt('submission'), net('NOT_FOUND'), {
      currentFingerprint: 'fp2',
    });
    expect(late.decision).toMatchObject({
      decision: 'require_resubmission_review',
      requiresFreshValidation: true,
    });
  });
  test('terminal workflows are blocked', async () => {
    expect((await decide(cp({ finalStatus: 'failed' }), net('NOT_FOUND'))).decision.decision).toBe(
      'recovery_blocked',
    );
  });
});

describe('retry manager', () => {
  test('completed stages are never repeated', () => {
    expect(() => assertSafeToRun(interruptedAt('validation', 'completed'), 'preparation')).toThrow(
      RetryRefusedError,
    );
  });
  test('duplicate submission is prevented after an unknown attempt', () => {
    const c = {
      ...interruptedAt('submission'),
      submissionAttempts: [{ attemptId: 'a', txHash: HASH, at: T, outcome: 'unknown' as const }],
    };
    expect(() => assertSafeToRun(c, 'submission')).toThrow(/unknown outcome/);
  });
  test('changed fingerprint blocks reuse', () => {
    expect(() => assertSafeToRun(interruptedAt('approval'), 'approval', 'other')).toThrow(
      /fresh validation/,
    );
  });
});

describe('execution', () => {
  function actions() {
    const calls: string[] = [];
    const a: StageActions = {
      revalidate: jest.fn(async () => ({ ok: true, reasons: [] })),
      run: jest.fn(async (stage: Stage) => {
        calls.push(stage);
      }),
    };
    return { a, calls };
  }
  test('dry run has no side effects and does not persist', async () => {
    const store = new FileCheckpointStore(dir);
    const c = interruptedAt('validation');
    const { decision } = await decide(c, net('NOT_FOUND'));
    const { a } = actions();
    const r = await executeRecovery(c, decision, a, store, new AuditRecorder(), { dryRun: true });
    expect(r).toMatchObject({ executed: false, dryRun: true });
    expect(a.run).not.toHaveBeenCalled();
    expect(a.revalidate).not.toHaveBeenCalled();
    expect(await store.list()).toEqual([]);
  });
  test('safe stage executes after revalidation and is checkpointed', async () => {
    const store = new FileCheckpointStore(dir);
    const c = interruptedAt('validation');
    const { decision } = await decide(c, net('NOT_FOUND'));
    const { a, calls } = actions();
    const r = await executeRecovery(c, decision, a, store, new AuditRecorder(), {});
    expect(r.executed).toBe(true);
    expect(calls).toEqual(['validation']);
    const saved = (await store.load('wf-1')) as WorkflowCheckpoint;
    expect(saved.stages[saved.stages.length - 1]).toMatchObject({
      stage: 'validation',
      status: 'completed',
    });
  });
  test('signing and submission need explicit, separate authorization', async () => {
    const store = new FileCheckpointStore(dir);
    const c = interruptedAt('signing');
    const { decision } = await decide(c, net('NOT_FOUND'));
    const { a } = actions();
    expect((await executeRecovery(c, decision, a, store, new AuditRecorder(), {})).reason).toMatch(
      /explicit authorization/,
    );
    expect(
      (
        await executeRecovery(c, decision, a, store, new AuditRecorder(), {
          authorization: { stages: ['submission'] },
        })
      ).executed,
    ).toBe(false);
    expect(a.run).not.toHaveBeenCalled();
    expect(
      (
        await executeRecovery(c, decision, a, store, new AuditRecorder(), {
          authorization: { stages: ['signing'] },
        })
      ).executed,
    ).toBe(true);
  });
  test('failed revalidation stops execution; non-executable decisions are refused', async () => {
    const store = new FileCheckpointStore(dir);
    const c = interruptedAt('validation');
    const { decision } = await decide(c, net('NOT_FOUND'));
    const { a } = actions();
    (a.revalidate as jest.Mock).mockResolvedValue({ ok: false, reasons: ['sequence stale'] });
    expect((await executeRecovery(c, decision, a, store, new AuditRecorder(), {})).reason).toMatch(
      /sequence stale/,
    );
    expect(a.run).not.toHaveBeenCalled();
    const review = (await decide(interruptedAt('submission'), net('FAILED'))).decision;
    expect((await executeRecovery(c, review, a, store, new AuditRecorder(), {})).executed).toBe(
      false,
    );
  });
  test('a throwing stage leaves the checkpoint as started (uncertain)', async () => {
    const store = new FileCheckpointStore(dir);
    const c = interruptedAt('validation');
    const { decision } = await decide(c, net('NOT_FOUND'));
    const a: StageActions = {
      revalidate: async () => ({ ok: true, reasons: [] }),
      run: async () => {
        throw new Error('boom');
      },
    };
    const r = await executeRecovery(c, decision, a, store, new AuditRecorder(), {});
    expect(r.executed).toBe(false);
    const saved = (await store.load('wf-1')) as WorkflowCheckpoint;
    expect(saved.stages[saved.stages.length - 1].status).toBe('started');
  });
});

describe('audit trail and reports', () => {
  test('entries are ordered with increasing sequence numbers', () => {
    const t = ['t1', 't2', 't3'];
    const audit = new AuditRecorder(() => t.shift() as string);
    audit.record('original_state', { stage: 'signing' });
    audit.record('interruption_detected');
    audit.record('recovery_decision', { decision: 'x' });
    expect(audit.entries().map((e) => [e.seq, e.at, e.kind])).toEqual([
      [0, 't1', 'original_state'],
      [1, 't2', 'interruption_detected'],
      [2, 't3', 'recovery_decision'],
    ]);
  });
  test('report lists pending stages, warnings and a recommendation; JSON and text agree', async () => {
    const c = {
      ...interruptedAt('submission'),
      submissionAttempts: [{ attemptId: 'a', txHash: HASH, at: T, outcome: 'unknown' as const }],
    };
    const { interruption, reconciliation, decision } = await decide(c, down);
    const report = buildReport(c, interruption, reconciliation, decision);
    expect(report.completedStages).toEqual([
      'preparation',
      'validation',
      'simulation',
      'approval',
      'signing',
    ]);
    expect(report.pendingStages).toEqual(['submission', 'confirmation']);
    expect(report.warnings.join(' ')).toMatch(/unknown outcome/);
    expect(JSON.parse(reportToJson(report)).recommendation.decision).toBe(
      'await_network_confirmation',
    );
    expect(reportToText(report)).toContain('RECOMMENDATION: await_network_confirmation');
  });
  test('persisted checkpoints and reports contain no secret material', async () => {
    const store = new FileCheckpointStore(dir);
    await store.save(interruptedAt('signing'));
    const file = await fs.readFile(path.join(dir, 'wf-1.json'), 'utf8');
    expect(file).not.toMatch(/\bS[A-Z2-7]{55}\b/);
    expect(file.toLowerCase()).not.toMatch(/secret|seed|private/);
  });
});
