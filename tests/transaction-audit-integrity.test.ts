import {
  AppendOnlyAuditLog,
  AuditEvent,
  DuplicateEventError,
  GENESIS_HASH,
  InvalidEventError,
  canonicalize,
  createCheckpoint,
  detectTampering,
  exportCheckpoint,
  exportVerifiedHistory,
  inspectWorkflow,
  redactMetadata,
  verifyAgainstCheckpoint,
  verifyChain,
  computeEventHash,
  changedFields,
} from '../examples/transaction-audit-integrity';

const SEED = 'S' + 'A'.repeat(55);

function build(n = 5, workflowId = 'wf-1'): AuditEvent[] {
  const log = new AppendOnlyAuditLog();
  const stages = [
    'preparation',
    'validation',
    'simulation',
    'approval',
    'signing',
    'submission',
    'confirmation',
  ] as const;
  for (let i = 0; i < n; i++) {
    log.append({
      eventId: `e${i}`,
      workflowId,
      eventType: 't',
      stage: stages[i % stages.length],
      outcome: 'succeeded',
      timestamp: `2026-01-01T00:00:0${i}.000Z`,
      metadata: { attempt: i },
    });
  }
  return log.getAll();
}
const clone = (e: AuditEvent[]): AuditEvent[] => JSON.parse(JSON.stringify(e));
const codes = (events: unknown[]) => verifyChain(events).issues.map((i) => i.code);
/** Attacker who edits an event AND recomputes its hash. */
function rehash(e: AuditEvent): void {
  const { hash: _h, ...rest } = e;
  void _h;
  e.hash = computeEventHash(rest);
}

describe('serialization', () => {
  test('is deterministic regardless of key construction order', () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe(
      canonicalize({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }),
    );
  });
  test('rejects non-finite numbers', () => {
    expect(() => canonicalize({ a: NaN })).toThrow();
  });
});

describe('append-only storage and hash chain', () => {
  test('first event references the genesis hash and links forward', () => {
    const ev = build(3);
    expect(ev[0].prevHash).toBe(GENESIS_HASH);
    expect(ev[1].prevHash).toBe(ev[0].hash);
    expect(ev[2].prevHash).toBe(ev[1].hash);
    expect(ev.map((e) => e.sequence)).toEqual([0, 1, 2]);
    expect(ev[0].hash).toMatch(/^[0-9a-f]{64}$/);
  });
  test('rejects duplicate and invalid ids, timestamps and tx hashes', () => {
    const log = new AppendOnlyAuditLog();
    const base = {
      eventId: 'a',
      workflowId: 'w',
      eventType: 't',
      stage: 'preparation',
      outcome: 'started',
      timestamp: '2026-01-01T00:00:00.000Z',
    } as const;
    log.append(base);
    expect(() => log.append(base)).toThrow(DuplicateEventError);
    expect(() => log.append({ ...base, eventId: 'bad id!' })).toThrow(InvalidEventError);
    expect(() => log.append({ ...base, eventId: 'b', timestamp: 'yesterday' })).toThrow(
      InvalidEventError,
    );
    expect(() => log.append({ ...base, eventId: 'c', txHash: 'xyz' })).toThrow(InvalidEventError);
    expect(log.length).toBe(1);
  });
  test('reads return copies; mutating them does not alter the log', () => {
    const log = new AppendOnlyAuditLog();
    log.append({
      eventId: 'a',
      workflowId: 'w',
      eventType: 't',
      stage: 'preparation',
      outcome: 'started',
      timestamp: '2026-01-01T00:00:00.000Z',
    });
    const copy = log.getAll();
    copy[0].outcome = 'failed';
    expect(log.getAll()[0].outcome).toBe('started');
    expect(verifyChain(log.getAll()).valid).toBe(true);
  });
  test('supports an optional Stellar transaction hash', () => {
    const log = new AppendOnlyAuditLog();
    const e = log.append({
      eventId: 'a',
      workflowId: 'w',
      eventType: 't',
      stage: 'submission',
      outcome: 'succeeded',
      timestamp: '2026-01-01T00:00:00.000Z',
      txHash: 'AB'.repeat(32),
    });
    expect(e.txHash).toBe('ab'.repeat(32));
  });
});

describe('verification and tamper detection', () => {
  test('unchanged and empty chains are valid', () => {
    expect(verifyChain(build(6)).valid).toBe(true);
    expect(verifyChain([])).toMatchObject({ valid: true, eventsChecked: 0 });
  });
  test('a valid chain never claims to prove authenticity', () => {
    expect(verifyChain(build(2)).provesAuthenticity).toBe(false);
    const t = inspectWorkflow(build(2), 'wf-1');
    expect(t.chainValid).toBe(true);
    expect(t.businessComplete).toBe(false);
    expect(t.note).toMatch(/does not prove/);
  });
  test('modified content is a hash mismatch on that event', () => {
    const ev = clone(build());
    ev[2].outcome = 'failed';
    const issues = verifyChain(ev).issues;
    expect(issues[0]).toMatchObject({ code: 'HASH_MISMATCH', eventId: 'e2' });
  });
  test('modified timestamp and workflow id are detected', () => {
    const a = clone(build());
    a[1].timestamp = '2026-02-02T00:00:00.000Z';
    expect(codes(a)).toContain('HASH_MISMATCH');
    const b = clone(build());
    b[3].workflowId = 'other';
    expect(codes(b)).toContain('HASH_MISMATCH');
  });
  test('editing + rehashing one event still breaks the next link', () => {
    const ev = clone(build());
    ev[1].outcome = 'failed';
    rehash(ev[1]);
    const issues = verifyChain(ev).issues;
    expect(issues.map((i) => i.code)).toEqual(['PREV_HASH_BROKEN']);
    expect(issues[0].eventId).toBe('e2');
  });
  test('altered previous hash is detected', () => {
    const ev = clone(build());
    ev[3].prevHash = 'f'.repeat(64);
    expect(codes(ev)).toEqual(expect.arrayContaining(['HASH_MISMATCH', 'PREV_HASH_BROKEN']));
  });
  test('removed middle event leaves a gap', () => {
    const ev = clone(build());
    ev.splice(2, 1);
    expect(codes(ev)).toEqual(expect.arrayContaining(['SEQUENCE_GAP', 'PREV_HASH_BROKEN']));
  });
  test('removed first event breaks genesis', () => {
    const ev = clone(build());
    ev.shift();
    expect(codes(ev)).toEqual(expect.arrayContaining(['SEQUENCE_GAP', 'GENESIS_INVALID']));
  });
  test('reordered records are reported', () => {
    const ev = clone(build());
    [ev[1], ev[2]] = [ev[2], ev[1]];
    expect(codes(ev)).toContain('SEQUENCE_REORDERED');
  });
  test('duplicate event identifiers are reported', () => {
    const ev = clone(build());
    ev[3].eventId = 'e1';
    expect(codes(ev)).toContain('DUPLICATE_EVENT_ID');
  });
  test('timestamp regression is only a warning', () => {
    const log = new AppendOnlyAuditLog();
    log.append({
      eventId: 'a',
      workflowId: 'w',
      eventType: 't',
      stage: 'preparation',
      outcome: 'started',
      timestamp: '2026-01-01T00:00:10.000Z',
    });
    log.append({
      eventId: 'b',
      workflowId: 'w',
      eventType: 't',
      stage: 'validation',
      outcome: 'started',
      timestamp: '2026-01-01T00:00:05.000Z',
    });
    const r = verifyChain(log.getAll());
    expect(r.valid).toBe(true);
    expect(r.issues[0]).toMatchObject({ code: 'TIMESTAMP_REGRESSION', severity: 'warning' });
  });
  test('partially corrupted logs are reported, not thrown', () => {
    const ev: unknown[] = clone(build(3));
    ev[1] = { eventId: 'x' };
    ev.push(null);
    const r = verifyChain(ev);
    expect(r.valid).toBe(false);
    expect(r.issues.filter((i) => i.code === 'MALFORMED_EVENT')).toHaveLength(2);
  });
  test('tamper report categorises issues and leaks no metadata values', () => {
    const ev = clone(build());
    ev[1].metadata = { attempt: 424242 };
    const report = detectTampering(ev);
    expect(report.tamperingDetected).toBe(true);
    expect(report.categories.modified_content).toHaveLength(1);
    expect(JSON.stringify(report)).not.toContain('424242');
  });
  test('changedFields names fields, not values', () => {
    const ev = build(2);
    const bad = { ...ev[1], outcome: 'failed' as const };
    expect(changedFields(ev[1], bad)).toEqual(['outcome']);
  });
});

describe('checkpoints', () => {
  test('generate, export and verify', () => {
    const ev = build(4);
    const json = exportCheckpoint(createCheckpoint(ev, '2026-01-01T00:00:00.000Z'));
    expect(JSON.parse(json)).toMatchObject({
      version: 1,
      sequence: 3,
      eventCount: 4,
      hash: ev[3].hash,
    });
    expect(verifyAgainstCheckpoint(ev, json)).toMatchObject({
      consistent: true,
      extendedSinceCheckpoint: false,
    });
  });
  test('an outdated checkpoint is consistent with an extended log', () => {
    const ev = build(5);
    const old = exportCheckpoint(createCheckpoint(ev.slice(0, 3)));
    expect(verifyAgainstCheckpoint(ev, old)).toMatchObject({
      consistent: true,
      outdated: true,
      extendedSinceCheckpoint: true,
    });
  });
  test('truncation is caught by the checkpoint even though the shorter chain is internally valid', () => {
    const ev = build(5);
    const cp = exportCheckpoint(createCheckpoint(ev));
    const truncated = ev.slice(0, 3);
    expect(verifyChain(truncated).valid).toBe(true);
    const r = verifyAgainstCheckpoint(truncated, cp);
    expect(r.consistent).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('CHECKPOINT_AHEAD_OF_LOG');
  });
  test('wholesale rewrite with valid hashes is caught only by the external checkpoint', () => {
    const ev = build(4);
    const cp = exportCheckpoint(createCheckpoint(ev));
    const rewritten = clone(ev);
    rewritten[1].outcome = 'failed';
    for (let i = 1; i < rewritten.length; i++) {
      rewritten[i].prevHash = rewritten[i - 1].hash;
      if (i === 1) rewritten[i].prevHash = ev[0].hash;
      rehash(rewritten[i]);
    }
    expect(verifyChain(rewritten).valid).toBe(true); // locally undetectable
    const r = verifyAgainstCheckpoint(rewritten, cp);
    expect(r.consistent).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('CHECKPOINT_MISMATCH');
  });
  test('empty-log checkpoint and malformed checkpoint', () => {
    expect(verifyAgainstCheckpoint([], exportCheckpoint(createCheckpoint([]))).consistent).toBe(
      true,
    );
    expect(verifyAgainstCheckpoint(build(1), '{not json').issues[0].code).toBe(
      'CHECKPOINT_MALFORMED',
    );
  });
});

describe('inspection and redaction', () => {
  test('reconstructs one workflow timeline and flags missing stages', () => {
    const log = new AppendOnlyAuditLog();
    ['preparation', 'validation'].forEach((stage, i) =>
      log.append({
        eventId: `a${i}`,
        workflowId: 'wf-a',
        eventType: 't',
        stage: stage as 'preparation',
        outcome: 'succeeded',
        timestamp: `2026-01-01T00:00:0${i}.000Z`,
      }),
    );
    log.append({
      eventId: 'b0',
      workflowId: 'wf-b',
      eventType: 't',
      stage: 'preparation',
      outcome: 'succeeded',
      timestamp: '2026-01-01T00:00:05.000Z',
    });
    const t = inspectWorkflow(log.getAll(), 'wf-a');
    expect(t.entries.map((e) => e.eventId)).toEqual(['a0', 'a1']);
    expect(t.missingStages).toContain('submission');
    expect(t.businessComplete).toBe(false);
  });
  test('flags entries touched by integrity issues and refuses to export unverified history', () => {
    const ev = clone(build(3));
    ev[1].outcome = 'failed';
    expect(inspectWorkflow(ev, 'wf-1').entries[1].integrity).toBe('flagged');
    expect(() => exportVerifiedHistory(ev, 'wf-1')).toThrow(/Refusing/);
    expect(JSON.parse(exportVerifiedHistory(build(3), 'wf-1')).chainValid).toBe(true);
  });
  test('redacts secrets by key and by value before persistence', () => {
    const log = new AppendOnlyAuditLog();
    const e = log.append({
      eventId: 'a',
      workflowId: 'w',
      eventType: 't',
      stage: 'signing',
      outcome: 'succeeded',
      timestamp: '2026-01-01T00:00:00.000Z',
      metadata: {
        secretKey: 'x',
        signedEnvelopeXdr: 'AAAA',
        note: `seed ${SEED}`,
        plain: SEED,
        ok: 'fine',
        n: 1,
      },
    });
    expect(e.metadata).toMatchObject({
      secretKey: '[REDACTED]',
      signedEnvelopeXdr: '[REDACTED]',
      plain: '[REDACTED]',
      ok: 'fine',
      n: 1,
    });
    expect(JSON.stringify(log.getAll())).not.toContain(SEED);
  });
  test('rejects non-primitive metadata and truncates long strings', () => {
    expect(() => redactMetadata({ tx: { nested: true } })).toThrow();
    expect((redactMetadata({ s: 'x'.repeat(1000) }).s as string).length).toBeLessThan(300);
  });
});
