import {
  EventCollector,
  HighCardinalityLabelError,
  RawLifecycleEvent,
  WorkflowStage,
  analyzePerformance,
  assertSafeLabels,
  buildDashboardSummary,
  calculateMetrics,
  classifyError,
  generateReport,
  percentile,
  renderHistogram,
  renderPrometheus,
  reportToText,
  safeErrorRef,
  summarize,
  workflowStatus,
} from '../examples/transaction-workflow-observability';

const T0 = Date.parse('2026-01-01T00:00:00Z');
const at = (s: number) => T0 + s * 1000;
const SEED = 'S' + 'B'.repeat(55);

function done(
  c: EventCollector,
  id: string,
  stage: WorkflowStage,
  start: number,
  end: number,
  extra: Partial<RawLifecycleEvent> = {},
) {
  c.record({ workflowId: id, stage, status: 'started', timestamp: at(start), ...extra });
  c.record({ workflowId: id, stage, status: 'completed', timestamp: at(end), ...extra });
}
function successful(c: EventCollector, id: string, base = 0) {
  done(c, id, 'preparation', base, base + 1);
  done(c, id, 'validation', base + 1, base + 2);
  done(c, id, 'simulation', base + 2, base + 4);
  done(c, id, 'approval', base + 4, base + 14);
  done(c, id, 'signing', base + 14, base + 15);
  done(c, id, 'submission', base + 15, base + 17);
  done(c, id, 'confirmation', base + 17, base + 22);
}
// Fixed clock so default 7-day retention does not discard fixed 2026-01-01 test data.
const mk = () => new EventCollector({ now: () => Date.parse('2026-01-02T00:00:00Z') });
const W = { fromMs: T0, toMs: T0 + 3600_000 };

describe('collection and normalization', () => {
  test('normalizes ISO and epoch timestamps and applies defaults', () => {
    const c = mk();
    c.record({
      workflowId: 'w',
      stage: 'preparation',
      status: 'started',
      timestamp: '2026-01-01T00:00:00Z',
    });
    c.record({ workflowId: 'w', stage: 'preparation', status: 'completed', timestamp: at(2) });
    const [a, b] = c.getEvents();
    expect(a.timeMs).toBe(T0);
    expect(b.timeMs).toBe(at(2));
    expect(a.workflowType).toBe('default');
  });
  test('duplicate lifecycle events are rejected and do not inflate metrics', () => {
    const c = mk();
    const ev: RawLifecycleEvent = {
      workflowId: 'w',
      stage: 'confirmation',
      status: 'completed',
      timestamp: at(1),
    };
    expect(c.record(ev)).toEqual({ accepted: true });
    expect(c.record(ev)).toEqual({ accepted: false, reason: 'duplicate' });
    expect(calculateMetrics(c.getEvents()).succeeded).toBe(1);
  });
  test('distinct retry attempts are not duplicates', () => {
    const c = mk();
    expect(
      c.record({
        workflowId: 'w',
        stage: 'submission',
        status: 'retry',
        attempt: 1,
        timestamp: at(1),
      }).accepted,
    ).toBe(true);
    expect(
      c.record({
        workflowId: 'w',
        stage: 'submission',
        status: 'retry',
        attempt: 2,
        timestamp: at(2),
      }).accepted,
    ).toBe(true);
  });
  test('invalid events are rejected', () => {
    const c = mk();
    expect(c.record({ workflowId: '', stage: 'preparation', status: 'started' }).reason).toBe(
      'invalid_event',
    );
    expect(c.record({ workflowId: 'w', stage: 'nope' as never, status: 'started' }).accepted).toBe(
      false,
    );
  });
  test('retention drops old events and enforces a size cap', () => {
    let now = at(0);
    const c = new EventCollector({ retentionMs: 10_000, maxEvents: 3, now: () => now });
    for (let i = 0; i < 5; i++)
      c.record({ workflowId: `w${i}`, stage: 'preparation', status: 'started', timestamp: at(i) });
    expect(c.getEvents().map((e) => e.workflowId)).toEqual(['w2', 'w3', 'w4']);
    now = at(100);
    c.prune();
    expect(c.getEvents()).toHaveLength(0);
  });
  test('only whitelisted fields are retained; secrets cannot leak in', () => {
    const c = mk();
    c.record({
      workflowId: 'w',
      stage: 'signing',
      status: 'failed',
      timestamp: at(1),
      errorMessage: `bad signer ${SEED} ${'A'.repeat(120)} ${'ab'.repeat(32)}`,
      secretKey: SEED,
      envelope: 'AAAA',
    } as RawLifecycleEvent);
    const json = JSON.stringify(c.getEvents());
    expect(json).not.toContain(SEED);
    expect(json).not.toMatch(/envelope|secretKey/);
    expect(json).not.toContain('ab'.repeat(32));
    expect(json).not.toContain('A'.repeat(100));
  });
});

describe('duration metrics', () => {
  test('stage durations across all stages, and confirmation delay', () => {
    const c = mk();
    successful(c, 'w1');
    successful(c, 'w2', 100);
    const m = calculateMetrics(c.getEvents(), W);
    const get = (s: WorkflowStage) => m.stageDurations[s];
    expect(get('preparation')).toMatchObject({ available: true, count: 2, meanMs: 1000 });
    expect(get('simulation')).toMatchObject({ meanMs: 2000 });
    expect(get('approval')).toMatchObject({ meanMs: 10_000 });
    expect(get('submission')).toMatchObject({ meanMs: 2000 });
    expect(get('confirmation')).toMatchObject({ meanMs: 5000 });
    expect(m.confirmationDelay).toMatchObject({ available: true, meanMs: 5000 });
    expect(m).toMatchObject({ totalWorkflows: 2, succeeded: 2, failed: 0, pending: 0 });
  });
  test('percentiles use nearest rank', () => {
    const s = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(s, 50)).toBe(5);
    expect(percentile(s, 95)).toBe(10);
    expect(summarize([10, 20, 30])).toMatchObject({ meanMs: 20, p50Ms: 20, maxMs: 30 });
  });
  test('unavailable is distinct from zero', () => {
    const m = calculateMetrics([], W);
    expect(m.stageDurations.preparation).toEqual({ available: false, reason: expect.any(String) });
    expect(m.failureRate.available).toBe(false);
    expect(m.totalWorkflows).toBe(0);
    const z = calculateMetrics(mk().getEvents());
    expect(z.confirmationDelay.available).toBe(false);
  });
});

describe('status classification', () => {
  test('successful, failed, pending and interrupted workflows', () => {
    const c = mk();
    successful(c, 'ok');
    c.record({ workflowId: 'bad', stage: 'submission', status: 'started', timestamp: at(1) });
    c.record({
      workflowId: 'bad',
      stage: 'submission',
      status: 'failed',
      timestamp: at(3),
      errorCode: 'tx_bad_seq',
    });
    c.record({ workflowId: 'wait', stage: 'approval', status: 'started', timestamp: at(1) });
    c.record({ workflowId: 'recovered', stage: 'submission', status: 'failed', timestamp: at(1) });
    c.record({
      workflowId: 'recovered',
      stage: 'submission',
      status: 'recovered',
      timestamp: at(5),
    });
    const m = calculateMetrics(c.getEvents(), W);
    expect({ s: m.succeeded, f: m.failed, p: m.pending, t: m.totalWorkflows }).toEqual({
      s: 1,
      f: 1,
      p: 2,
      t: 4,
    });
    expect(m.failureRate).toEqual({ available: true, value: 0.5 });
    expect(workflowStatus([])).toBe('pending');
  });
});

describe('missing and partial data', () => {
  test('missing/invalid timestamps are excluded from durations and counted', () => {
    const c = mk();
    c.record({ workflowId: 'w', stage: 'preparation', status: 'started', timestamp: at(0) });
    c.record({ workflowId: 'w', stage: 'preparation', status: 'completed' });
    c.record({ workflowId: 'w', stage: 'validation', status: 'started', timestamp: 'garbage' });
    c.record({ workflowId: 'w', stage: 'validation', status: 'completed', timestamp: at(2) });
    const m = calculateMetrics(c.getEvents(), W);
    expect(m.stageDurations.preparation.available).toBe(false);
    expect(m.stageDurations.validation.available).toBe(false);
    expect(m.dataQuality).toMatchObject({ eventsWithoutTimestamp: 2, incompleteStageDurations: 2 });
  });
  test('negative durations (clock skew) are not averaged in', () => {
    const c = mk();
    done(c, 'w', 'preparation', 5, 1);
    expect(calculateMetrics(c.getEvents(), W).stageDurations.preparation.available).toBe(false);
  });
  test('partial histories still produce metrics for what exists', () => {
    const c = mk();
    done(c, 'w', 'signing', 0, 3);
    const m = calculateMetrics(c.getEvents(), W);
    expect(m.stageDurations.signing).toMatchObject({ available: true, meanMs: 3000 });
    expect(m.stageDurations.confirmation.available).toBe(false);
  });
});

describe('error classification', () => {
  test.each([
    ['submission', 'tx_bad_seq', undefined, 'submission'],
    ['signing', 'tx_bad_auth', undefined, 'authorization'],
    ['simulation', undefined, 'preflight failed: footprint', 'simulation'],
    ['submission', undefined, 'connect ETIMEDOUT', 'network'],
    ['validation', undefined, 'malformed amount', 'validation'],
    ['confirmation', undefined, 'getTransaction NOT_FOUND', 'confirmation_lookup'],
    ['preparation', undefined, 'checkpoint write failed', 'persistence_recovery'],
    ['approval', undefined, 'denied', 'authorization'],
    ['preparation', undefined, 'weird', 'unknown'],
  ] as const)('%s %s %s -> %s', (stage, code, message, expected) => {
    expect(classifyError(stage, code, message)).toBe(expected);
  });
  test('original reference is preserved but redacted and truncated', () => {
    expect(safeErrorRef('tx_bad_seq')).toBe('tx_bad_seq');
    expect(safeErrorRef(undefined, `x ${SEED}`)).toBe('x [seed]');
    expect((safeErrorRef(undefined, 'z'.repeat(500)) as string).length).toBeLessThan(200);
    expect(safeErrorRef()).toBeUndefined();
  });
});

describe('retry and recovery metrics', () => {
  test('counts retries, recoveries and repeatedly recovering workflows', () => {
    const c = mk();
    for (let i = 1; i <= 3; i++)
      c.record({
        workflowId: 'flaky',
        stage: 'submission',
        status: 'retry',
        attempt: i,
        timestamp: at(i),
      });
    c.record({ workflowId: 'flaky', stage: 'submission', status: 'recovered', timestamp: at(9) });
    c.record({
      workflowId: 'once',
      stage: 'submission',
      status: 'retry',
      attempt: 1,
      timestamp: at(1),
    });
    const m = calculateMetrics(c.getEvents(), W);
    expect(m).toMatchObject({ retries: 4, recoveries: 1, workflowsWithRepeatedRecovery: 1 });
    const { findings } = analyzePerformance(c.getEvents(), W);
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: 'repeated_recovery', subject: 'flaky' }),
    );
  });
});

describe('multiple time windows and analysis', () => {
  test('aggregates per window and flags failure-rate increases and slow stages', () => {
    const c = mk();
    const HOUR = 3600;
    for (let i = 0; i < 4; i++) successful(c, `prev-${i}`, i * 10); // previous hour all succeed
    for (let i = 0; i < 4; i++) {
      const base = HOUR + i * 100;
      c.record({
        workflowId: `cur-${i}`,
        stage: 'submission',
        status: 'started',
        timestamp: at(base),
      });
      if (i < 3)
        c.record({
          workflowId: `cur-${i}`,
          stage: 'submission',
          status: 'failed',
          timestamp: at(base + 20),
          errorMessage: 'ETIMEDOUT',
        });
      else successful(c, `cur-${i}`, base);
    }
    const cur = { fromMs: at(HOUR), toMs: at(2 * HOUR) };
    const { current, previous, findings } = analyzePerformance(c.getEvents(), cur);
    expect(previous.succeeded).toBe(4);
    expect(current.failed).toBe(3);
    expect(findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining(['failure_rate_increase', 'recurring_error', 'slow_stage']),
    );
    expect(findings.find((f) => f.kind === 'recurring_error')?.subject).toBe('network');
    expect(findings.find((f) => f.kind === 'slow_stage')?.subject).toBe('submission');
  });
  test('trend is reported as unassessable when the previous window has no data', () => {
    const c = mk();
    c.record({ workflowId: 'a', stage: 'submission', status: 'failed', timestamp: at(10) });
    const { findings } = analyzePerformance(c.getEvents(), { fromMs: at(0), toMs: at(100) });
    expect(findings.find((f) => f.kind === 'failure_rate_increase')?.detail).toMatch(
      /cannot be assessed/,
    );
  });
});

describe('prometheus export', () => {
  function metrics() {
    const c = mk();
    successful(c, 'w1');
    c.record({
      workflowId: 'w2',
      stage: 'submission',
      status: 'failed',
      timestamp: at(5),
      errorMessage: 'ETIMEDOUT',
    });
    return calculateMetrics(c.getEvents(), W);
  }
  test('renders valid exposition text', () => {
    const text = renderPrometheus(metrics());
    expect(text).toContain('# TYPE stellar_workflow_workflows gauge');
    expect(text).toContain('stellar_workflow_workflows{status="succeeded"} 1');
    expect(text).toContain('stellar_workflow_errors{category="network"} 1');
    expect(text).toContain(
      'stellar_workflow_stage_duration_seconds{stage="confirmation",quantile="0.95"} 5',
    );
    expect(text).toMatch(/^# HELP .*\n# TYPE /m);
    expect(text.endsWith('\n')).toBe(true);
  });
  test('supports configurable names and constant labels; omits unavailable metrics', () => {
    const text = renderPrometheus(calculateMetrics([], W), {
      prefix: 'acme_tx',
      constLabels: { env: 'test' },
    });
    expect(text).toContain('acme_tx_workflows{env="test",status="failed"} 0');
    expect(text).not.toContain('stage_duration_seconds{');
    expect(text).not.toContain('failure_ratio');
  });
  test('rejects high-cardinality labels', () => {
    expect(() => assertSafeLabels({ tx_hash: 'x' })).toThrow(HighCardinalityLabelError);
    expect(() => assertSafeLabels({ workflowId: 'x' })).toThrow(HighCardinalityLabelError);
    expect(() => assertSafeLabels({ env: 'ab'.repeat(32) })).toThrow(/hash or account/);
    expect(() => assertSafeLabels({ env: 'G' + 'A'.repeat(55) })).toThrow(
      HighCardinalityLabelError,
    );
    expect(() => renderPrometheus(metrics(), { constLabels: { account: 'x' } })).toThrow(
      HighCardinalityLabelError,
    );
    expect(() => assertSafeLabels({ stage: 'signing', status: 'ok' })).not.toThrow();
  });
  test('exported text never contains workflow ids, hashes or secrets', () => {
    const c = mk();
    c.record({
      workflowId: 'secret-wf-123',
      stage: 'signing',
      status: 'failed',
      timestamp: at(1),
      errorMessage: SEED,
    });
    const text = renderPrometheus(calculateMetrics(c.getEvents(), W));
    expect(text).not.toContain('secret-wf-123');
    expect(text).not.toContain(SEED);
  });
  test('histogram output is cumulative and escapes labels', () => {
    const h = renderHistogram('d', [100, 700, 3000], { stage: 'a"b' }, [0.5, 1, 5]);
    expect(h).toContain('d_bucket{stage="a\\"b",le="0.5"} 1');
    expect(h).toContain('d_bucket{stage="a\\"b",le="1"} 2');
    expect(h).toContain('d_bucket{stage="a\\"b",le="+Inf"} 3');
    expect(h).toContain('d_count{stage="a\\"b"} 3');
  });
});

describe('dashboard summary and report', () => {
  test('time-series buckets, status distribution and stage summaries', () => {
    const c = mk();
    successful(c, 'a', 10);
    successful(c, 'b', 1900);
    const s = buildDashboardSummary(c.getEvents(), { fromMs: T0, toMs: T0 + 3600_000 }, 1800_000);
    expect(s.series).toHaveLength(2);
    expect(s.series.map((p) => p.succeeded)).toEqual([1, 1]);
    expect(s.statusDistribution).toEqual({ succeeded: 2, failed: 0, pending: 0 });
    expect(s.stages.find((x) => x.stage === 'approval')).toMatchObject({
      available: true,
      p95Ms: 10_000,
    });
    expect(s.series[0].failureRate).toBe(0);
    expect(() => buildDashboardSummary([], { fromMs: 5, toMs: 1 }, 10)).toThrow();
  });
  test('empty buckets report null failure rate, not zero', () => {
    const s = buildDashboardSummary([], W, 1800_000);
    expect(s.series.every((p) => p.failureRate === null && p.workflows === 0)).toBe(true);
  });
  test('report states period, rates, findings and data limitations', () => {
    const c = mk();
    successful(c, 'a');
    c.record({ workflowId: 'p', stage: 'approval', status: 'started', timestamp: 'bad' });
    const r = generateReport(c.getEvents(), W);
    expect(r).toMatchObject({ workflowVolume: 2, successRate: 1, failureRate: 0 });
    expect(r.dataLimitations.join(' ')).toMatch(/no valid timestamp/);
    expect(r.dataLimitations.join(' ')).toMatch(/not Stellar network health/);
    expect(reportToText(r)).toContain('Workflows: 2');
    expect(generateReport([], W).successRate).toBeNull();
  });
});
