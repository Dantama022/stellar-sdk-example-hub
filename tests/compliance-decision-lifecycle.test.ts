import { Keypair } from '@stellar/stellar-sdk';
import {
  HistoricalDecisionQuery,
  LifecycleEvent,
  LifecycleEventInput,
  LifecycleEventStore,
  buildLifecycleAuditReport,
  canonicalize,
  checkTransition,
  eventDigest,
  formatLifecycleAuditReport,
  readerFromEvents,
  reconstructState,
  runLifecycleDemo,
  verifyIntegrity,
} from '../examples/compliance/decision-lifecycle';
import {
  COMPLETE_PATH,
  makeEvents,
  storeWith,
} from '../examples/compliance/decision-lifecycle/fixtures';

const events = () => storeWith('d1').events('d1');
const codes = (list: LifecycleEvent[]) => verifyIntegrity(list).issues.map((i) => i.code);
const next = (overrides: Partial<LifecycleEventInput>): LifecycleEventInput => ({
  eventId: 'extra',
  decisionId: 'd1',
  type: 'correction',
  previousState: 'closed',
  resultingState: 'closed',
  timestamp: '2026-12-15T00:00:00.000Z',
  actorId: 'auditor',
  ...overrides,
});

describe('recording', () => {
  it('assigns monotonic ordering and protects stored events', () => {
    const store = storeWith('d1');
    const copy = store.events('d1');
    expect(copy.map((e) => e.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    copy[0].actorId = 'rewritten';
    expect(store.events('d1')[0].actorId).toBe('system');
    expect(store.record('d1')).toMatchObject({ state: 'closed', sequence: 9 });
  });

  it.each([
    ['duplicate id', { eventId: 'd1-e1' }, 'Duplicate'],
    ['missing actor', { actorId: '' }, 'actorId'],
    ['bad timestamp', { timestamp: 'soon' }, 'valid date'],
    ['wrong previous state', { previousState: 'approved' as const }, 'expects state'],
    ['invalid transition', { type: 'revalidation' as const }, 'may not move'],
    ['unknown corrected event', { correctsEventId: 'nope', metadata: { reason: 'x' } }, 'not part'],
    ['secret in metadata', { metadata: { reason: Keypair.random().secret() } }, 'secret'],
  ])('rejects %s and keeps the reason', (_name, overrides, reason) => {
    const store = storeWith('d1');
    const result = store.append(next(overrides));
    expect(result.accepted).toBe(false);
    expect(store.rejections('d1')[0].reason).toContain(reason);
    expect(store.events('d1')).toHaveLength(9);
  });

  it('appends corrections that reference the original without rewriting it', () => {
    const store = storeWith('d1', COMPLETE_PATH.slice(0, 4));
    const original = store.events('d1');
    const result = store.append(
      next({
        previousState: 'rejected',
        resultingState: 'approved',
        correctsEventId: 'd1-e4',
        metadata: { reason: 'Recorded the wrong outcome.' },
      }),
    );
    expect(result.accepted).toBe(true);
    const after = store.events('d1');
    expect(after.slice(0, 4)).toEqual(original);
    expect(reconstructState(after).state).toBe('approved');
    expect(reconstructState(after, { sequence: 4 }).state).toBe('rejected');
  });

  it('supports configured transition rules', () => {
    const store = new LifecycleEventStore([
      { type: 'decision_created', from: [null], to: ['approved'] },
    ]);
    expect(store.append({ ...makeEvents('d1')[0], resultingState: 'approved' }).accepted).toBe(
      true,
    );
    expect(
      checkTransition(
        { type: 'closure', previousState: 'approved', resultingState: 'closed' },
        'approved',
      ),
    ).toBeNull();
  });
});

describe('reconstruction', () => {
  it('rebuilds current and historical state', () => {
    expect(reconstructState(events()).state).toBe('closed');
    expect(reconstructState(events(), { sequence: 4 }).state).toBe('rejected');
    expect(reconstructState(events(), { timestamp: '2026-12-07T12:00:00.000Z' }).state).toBe(
      'appeal_resolved',
    );
    expect(reconstructState(events(), { timestamp: '2025-01-01T00:00:00.000Z' }).state).toBeNull();
  });

  it('orders identical timestamps by sequence regardless of input order', () => {
    const same = events().map((e) => ({ ...e, timestamp: '2026-12-01T00:00:00.000Z' }));
    expect(reconstructState([...same].reverse()).state).toBe('closed');
  });

  it('refuses to guess over gaps, ambiguity and contradictory states', () => {
    const list = events();
    const problems = (input: LifecycleEvent[]) => {
      const result = reconstructState(input);
      expect(result.state).toBeNull();
      return result.problems.map((p) => p.code);
    };
    expect(problems(list.filter((e) => e.sequence !== 4))).toContain('missing_sequence');
    expect(problems([...list, { ...list[8], eventId: 'twin' }])).toContain('ambiguous_ordering');
    expect(
      problems(list.map((e) => (e.sequence === 4 ? { ...e, resultingState: 'approved' } : e))),
    ).toContain('invalid_transition');
    expect(reconstructState(list.slice(1)).lastSafeState).toBeNull();
  });

  it('flags time queries where timestamps contradict sequence', () => {
    const list = events().map((e) =>
      e.sequence === 2 ? { ...e, timestamp: '2026-12-30T00:00:00.000Z' } : e,
    );
    const result = reconstructState(list, { timestamp: '2026-12-05T00:00:00.000Z' });
    expect(result.problems.map((p) => p.code)).toContain('ambiguous_ordering');
  });
});

describe('integrity', () => {
  it('is canonical and accepts an untouched history', () => {
    expect(canonicalize({ b: 1, a: [null, 'x'], c: undefined })).toBe('{"a":[null,"x"],"b":1}');
    expect(() => canonicalize({ at: new Date() })).toThrow();
    expect(verifyIntegrity(events()).valid).toBe(true);
    expect(events()).toEqual(events());
  });

  it('detects altered, missing, duplicated and reordered events', () => {
    const list = events();
    expect(codes(list.map((e, i) => (i === 3 ? { ...e, actorId: 'x' } : e)))).toEqual([
      'altered_event',
    ]);
    expect(codes(list.filter((e) => e.sequence !== 4))).toEqual(['missing_event']);
    expect(codes([...list, list[8]])).toEqual(['duplicated_event']);
    expect(codes([list[1], list[0], ...list.slice(2)])).toEqual(['reordered_events']);
    const resigned = { ...list[3], actorId: 'x' };
    resigned.digest = eventDigest(resigned);
    expect(codes(list.map((e, i) => (i === 3 ? resigned : e)))).toEqual(['broken_link']);
  });

  it('needs a trusted anchor to detect truncation', () => {
    const list = events();
    const anchor = { sequence: 9, digest: list[8].digest };
    expect(verifyIntegrity(list.slice(0, 8)).valid).toBe(true);
    expect(verifyIntegrity(list.slice(0, 8), { anchor }).issues[0].code).toBe('anchor_mismatch');
  });

  it('compares state snapshots', () => {
    const snapshots = [{ decisionId: 'd1', sequence: 4, state: 'approved' as const }];
    expect(verifyIntegrity(events(), { snapshots }).issues[0].code).toBe('snapshot_mismatch');
  });
});

describe('queries and reports', () => {
  const store = storeWith('d1');
  storeWith('d2', COMPLETE_PATH.slice(0, 3))
    .events('d2')
    .forEach((event) => store.append(event));
  const query = new HistoricalDecisionQuery(store);

  it('answers historical questions', () => {
    expect(query.changedBetween('2026-12-08T00:00:00Z', '2026-12-31T00:00:00Z')).toEqual(['d1']);
    expect(query.enteredState('evidence_review')).toEqual(['d1', 'd2']);
    expect(query.eventsForAppeal('apl-d1')).toHaveLength(4);
    expect(query.incompleteHistories()).toEqual([
      { decisionId: 'd2', kind: 'open', detail: 'Stopped at evidence_review.' },
    ]);
    expect(query.compareStates('d1', { sequence: 4 }, { sequence: 8 })).toMatchObject({
      before: 'rejected',
      after: 'outcome_implemented',
      changed: true,
      interveningEventIds: ['d1-e5', 'd1-e6', 'd1-e7', 'd1-e8'],
    });
    expect(query.trace('d1')).toMatchObject({
      evidence: [{ evidenceId: 'ev-1', revisionId: '1' }],
      appealIds: ['apl-d1'],
      reviewEventIds: ['d1-e3', 'd1-e4', 'd1-e6', 'd1-e7'],
    });
  });

  it('identifies corrupted histories', () => {
    const damaged = readerFromEvents(events().filter((e) => e.sequence !== 2));
    expect(new HistoricalDecisionQuery(damaged).incompleteHistories()[0].kind).toBe('corrupted');
  });

  it('produces deterministic reports that separate facts from warnings', () => {
    const reports = runLifecycleDemo();
    expect(reports).toEqual(runLifecycleDemo());
    expect(reports.modified_event.integrity.valid).toBe(false);
    expect(reports.invalid_transition.rejectedAttempts).toHaveLength(1);
    expect(reports.missing_event.reconstructed.currentState).toBeNull();
    const text = formatLifecycleAuditReport(
      buildLifecycleAuditReport(store, 'd1', { generatedAt: 'now', at: { sequence: 4 } }),
    );
    expect(text).toContain('== Reconstructed facts ==');
    expect(text).toContain('== Integrity and warnings ==');
    expect(text).toContain('No trusted anchor');
  });
});
