import { promises as fs } from 'fs';
import path from 'path';
import {
  BreachDetector,
  ConsoleNotifier,
  EXAMPLE_POLICIES,
  MonitoredWorkflow,
  NotificationDispatcher,
  Notifier,
  PolicyError,
  PolicyRegistry,
  SlaMonitor,
  SlaPolicy,
  StageEvaluation,
  analyzeHistory,
  buildBreachReport,
  evaluateWorkflow,
  formatBreachReport,
  parseTime,
  severityFor,
  trackDeadline,
  validatePolicy,
} from '../examples/transaction-workflow-sla-monitor';

const T = Date.parse('2026-01-01T00:00:00Z');
const policy = (over: Partial<SlaPolicy> = {}): SlaPolicy => ({
  policyId: 'p',
  version: 1,
  workflowType: 'payment',
  enabled: true,
  measure: 'wall_clock',
  stages: {
    submission: { maxDurationMs: 10_000 },
    confirmation: { maxDurationMs: 60_000, warnAtRatio: 0.5 },
  },
  ...over,
});
const wf = (
  stages: MonitoredWorkflow['stages'],
  id = 'wf-1',
  type = 'payment',
): MonitoredWorkflow => ({ workflowId: id, workflowType: type, stages });
const outcome = (w: MonitoredWorkflow, now: number, p = policy()) =>
  evaluateWorkflow(w, p, now).map((e) => [e.stage, e.outcome]);

describe('policy validation and registry', () => {
  test('example and sensible policies are valid', () => {
    EXAMPLE_POLICIES.forEach((p) => expect(validatePolicy(p)).toEqual([]));
  });
  test.each([
    ['non-object', null, /object/],
    ['bad id', { ...policy(), policyId: 'a b' }, /policyId/],
    ['version 0', { ...policy(), version: 0 }, /version/],
    ['float version', { ...policy(), version: 1.5 }, /version/],
    ['no stages', { ...policy(), stages: {} }, /at least one stage/],
    ['unknown stage', { ...policy(), stages: { bogus: { maxDurationMs: 1 } } }, /unknown stage/],
    [
      'zero duration',
      { ...policy(), stages: { submission: { maxDurationMs: 0 } } },
      /maxDurationMs/,
    ],
    [
      'NaN duration',
      { ...policy(), stages: { submission: { maxDurationMs: NaN } } },
      /maxDurationMs/,
    ],
    [
      'warn > 1',
      { ...policy(), stages: { submission: { maxDurationMs: 5, warnAtRatio: 1.2 } } },
      /warnAtRatio/,
    ],
    ['bad measure', { ...policy(), measure: 'cpu' }, /measure/],
    ['enabled missing', { ...policy(), enabled: undefined }, /enabled/],
  ])('rejects %s', (_n, p, re) => {
    expect(validatePolicy(p).join(' ')).toMatch(re as RegExp);
  });
  test('registry validates, is immutable per version and picks the latest active', () => {
    const r = new PolicyRegistry();
    expect(() => r.register(policy({ version: 0 }))).toThrow(PolicyError);
    r.register(policy());
    expect(() => r.register(policy({ stages: { submission: { maxDurationMs: 1 } } }))).toThrow(
      /immutable|already registered/,
    );
    r.register(policy({ version: 2 }));
    r.register(policy({ version: 3, enabled: false }));
    expect(r.latestActive('payment')?.version).toBe(2);
    expect(r.latestActive('other')).toBeUndefined();
    const copy = r.get('p', 1) as SlaPolicy;
    copy.stages.submission = { maxDurationMs: 1 };
    expect((r.get('p', 1) as SlaPolicy).stages.submission?.maxDurationMs).toBe(10_000);
  });
  test('disabled policies produce no evaluations', () => {
    expect(
      evaluateWorkflow(
        wf([{ stage: 'submission', startedAt: T }]),
        policy({ enabled: false }),
        T + 1e9,
      ),
    ).toEqual([]);
  });
});

describe('deadlines', () => {
  test('elapsed, remaining and overdue', () => {
    expect(trackDeadline(T, 10_000, T + 4_000)).toMatchObject({
      elapsedMs: 4_000,
      remainingMs: 6_000,
      overdue: false,
      deadlineAt: T + 10_000,
    });
    expect(trackDeadline(T, 10_000, T + 12_000)).toMatchObject({
      remainingMs: -2_000,
      overdue: true,
    });
  });
  test('start in the future is rejected, not computed', () => {
    expect(trackDeadline(T + 5, 10, T)).toBeUndefined();
  });
  test('parseTime handles ISO, epoch ms and garbage', () => {
    expect(parseTime('2026-01-01T00:00:00Z')).toBe(T);
    expect(parseTime(T)).toBe(T);
    for (const bad of [undefined, null, '', 'nope', NaN, -5, 0, {}])
      expect(parseTime(bad)).toBeUndefined();
  });
});

describe('evaluation outcomes', () => {
  const pending = wf([{ stage: 'submission', startedAt: T }]);
  test('within_sla, approaching_deadline, breached', () => {
    expect(outcome(pending, T + 2_000)).toEqual([['submission', 'within_sla']]);
    expect(outcome(pending, T + 8_000)).toEqual([['submission', 'approaching_deadline']]);
    expect(outcome(pending, T + 10_001)).toEqual([['submission', 'breached']]);
  });
  test('exact boundaries: warn point is approaching, deadline itself is not yet a breach', () => {
    expect(outcome(pending, T + 7_999)[0][1]).toBe('within_sla');
    expect(outcome(pending, T + 8_000)[0][1]).toBe('approaching_deadline'); // default 0.8
    expect(outcome(pending, T + 10_000)[0][1]).toBe('approaching_deadline'); // equals max: not breached
    expect(outcome(pending, T + 10_001)[0][1]).toBe('breached');
  });
  test('per-stage warn ratio and independent limits', () => {
    const w = wf([
      { stage: 'submission', startedAt: T },
      { stage: 'confirmation', startedAt: T },
    ]);
    expect(outcome(w, T + 30_000)).toEqual([
      ['submission', 'breached'],
      ['confirmation', 'approaching_deadline'],
    ]);
  });
  test('completed workflows are judged on actual completion time, not current status', () => {
    const fast = wf([{ stage: 'submission', startedAt: T, completedAt: T + 10_000 }]);
    const slow = wf([{ stage: 'submission', startedAt: T, completedAt: T + 10_001 }]);
    // Evaluated "much later": still judged by when it completed.
    expect(outcome(fast, T + 1e9)).toEqual([['submission', 'completed_within_sla']]);
    expect(outcome(slow, T + 1)).toEqual([['submission', 'completed_after_sla']]);
    const e = evaluateWorkflow(slow, policy(), T)[0];
    expect(e).toMatchObject({
      actualMs: 10_001,
      expectedMs: 10_000,
      completed: true,
      severity: 'minor',
    });
  });
  test('pending and interrupted workflows: unstarted stages are not evaluated', () => {
    const w = wf([{ stage: 'submission', startedAt: T, completedAt: T + 100 }]);
    expect(outcome(w, T + 1e9)).toEqual([['submission', 'completed_within_sla']]); // confirmation never started: no breach invented
  });
  test('missing and invalid timestamps are not_evaluable, never compliant', () => {
    const cases: MonitoredWorkflow['stages'] = [
      { stage: 'submission' },
      { stage: 'submission', startedAt: 'garbage' },
      { stage: 'submission', completedAt: T },
      { stage: 'submission', startedAt: T, completedAt: 'bad' },
      { stage: 'submission', startedAt: T + 100, completedAt: T },
      { stage: 'submission', startedAt: T + 1e6 },
    ];
    for (const stage of cases) {
      const [e] = evaluateWorkflow(wf([stage]), policy(), T);
      expect(e.outcome).toBe('not_evaluable');
      expect(e.reason).toBeTruthy();
      expect(e.actualMs).toBeUndefined();
    }
  });
  test('severity scales with overrun', () => {
    expect(severityFor(11, 10)).toBe('minor');
    expect(severityFor(15, 10)).toBe('major');
    expect(severityFor(20, 10)).toBe('critical');
  });
});

describe('breach detection', () => {
  test('records stage, versions, expected and actual; detects multiple breaches in one workflow', () => {
    const w = wf([
      { stage: 'submission', startedAt: T, errorClass: 'network' },
      { stage: 'confirmation', startedAt: T },
    ]);
    const d = new BreachDetector();
    const breaches = d.detect(evaluateWorkflow(w, policy({ version: 4 }), T + 120_000));
    expect(
      breaches.map((b) => [b.stage, b.policyVersion, b.expectedMs, b.actualMs, b.severity]),
    ).toEqual([
      ['submission', 4, 10_000, 120_000, 'critical'],
      ['confirmation', 4, 60_000, 120_000, 'critical'],
    ]);
    expect(breaches[0].errorClass).toBe('network');
  });
  test('the same breach is reported once, even when re-evaluated or later completed', () => {
    const d = new BreachDetector();
    const p = policy();
    const w = wf([{ stage: 'submission', startedAt: T }]);
    expect(d.detect(evaluateWorkflow(w, p, T + 20_000))).toHaveLength(1);
    expect(d.detect(evaluateWorkflow(w, p, T + 30_000))).toHaveLength(0);
    const done = wf([{ stage: 'submission', startedAt: T, completedAt: T + 40_000 }]);
    expect(d.detect(evaluateWorkflow(done, p, T + 50_000))).toHaveLength(0);
    expect(d.all()).toMatchObject([{ completionStatus: 'completed', actualMs: 40_000 }]);
  });
  test('compliant and not_evaluable results are never breaches', () => {
    const d = new BreachDetector();
    expect(
      d.detect(
        evaluateWorkflow(
          wf([
            { stage: 'submission', startedAt: T, completedAt: T + 1 },
            { stage: 'confirmation' },
          ]),
          policy(),
          T + 5,
        ),
      ),
    ).toEqual([]);
  });
  test('reports contain required fields and no sensitive data', () => {
    const d = new BreachDetector();
    const [b] = d.detect(
      evaluateWorkflow(
        wf([{ stage: 'submission', startedAt: T, errorClass: 'timeout' }]),
        policy(),
        T + 16_000,
      ),
    );
    const r = buildBreachReport(b);
    expect(r).toMatchObject({
      workflowId: 'wf-1',
      workflowType: 'payment',
      policyId: 'p',
      policyVersion: 1,
      stage: 'submission',
      expectedMs: 10_000,
      actualMs: 16_000,
      overByMs: 6_000,
      severity: 'major',
      completionStatus: 'pending',
      errorClass: 'timeout',
    });
    expect(r.detectedAt).toBe(new Date(T + 16_000).toISOString());
    expect(formatBreachReport(r)).toContain('policy=p@v1');
  });
});

describe('notifications', () => {
  const evalWarn = (): StageEvaluation =>
    evaluateWorkflow(wf([{ stage: 'submission', startedAt: T }]), policy(), T + 9_000)[0];
  test('console notifier prints a structured line', () => {
    const lines: string[] = [];
    new ConsoleNotifier((l) => lines.push(l)).notify({
      kind: 'breach',
      workflowId: 'w',
      workflowType: 'payment',
      stage: 'submission',
      policyId: 'p',
      policyVersion: 2,
      expectedMs: 1,
      actualMs: 2,
      at: '',
    });
    expect(lines[0]).toBe('[sla:breach] payment/w submission 2/1ms policy=p@v2');
  });
  test('duplicates are suppressed and failing notifiers never throw or block others', async () => {
    const sent: string[] = [];
    const bad: Notifier = {
      notify: () => {
        throw new Error('webhook down');
      },
    };
    const good: Notifier = {
      notify: (p) => {
        sent.push(p.kind);
      },
    };
    const dispatcher = new NotificationDispatcher([bad, good]);
    expect(await dispatcher.warn(evalWarn())).toBe(true);
    expect(await dispatcher.warn(evalWarn())).toBe(false);
    expect(sent).toEqual(['warning']);
    expect(dispatcher.failures).toBe(1);
    const b = new BreachDetector().detect(
      evaluateWorkflow(wf([{ stage: 'submission', startedAt: T }]), policy(), T + 50_000),
    )[0];
    expect(await dispatcher.breach(b)).toBe(true);
    expect(await dispatcher.breach(b)).toBe(false);
    expect(sent).toEqual(['warning', 'breach']);
  });
  test('an async rejecting notifier is also isolated', async () => {
    const d = new NotificationDispatcher([{ notify: () => Promise.reject(new Error('x')) }]);
    await expect(d.warn(evalWarn())).resolves.toBe(true);
    expect(d.failures).toBe(1);
  });
});

describe('policy versioning through the monitor', () => {
  function setup() {
    const registry = new PolicyRegistry();
    registry.register(policy({ stages: { submission: { maxDurationMs: 10_000 } } }));
    const sent: string[] = [];
    const monitor = new SlaMonitor(registry, [
      {
        notify: (p) => {
          sent.push(`${p.kind}:${p.workflowId}:v${p.policyVersion}`);
        },
      },
    ]);
    return { registry, monitor, sent };
  }
  test('in-flight workflows keep their policy version; new workflows get the latest', async () => {
    const { registry, monitor } = setup();
    const old = wf([{ stage: 'submission', startedAt: T }], 'old');
    expect((await monitor.evaluate(old, T + 1_000)).evaluations[0].policyVersion).toBe(1);
    registry.register(policy({ version: 2, stages: { submission: { maxDurationMs: 2_000 } } }));
    const o = (await monitor.evaluate(old, T + 5_000)).evaluations[0];
    expect(o).toMatchObject({ policyVersion: 1, outcome: 'within_sla' }); // still the 10s rule
    const fresh = wf([{ stage: 'submission', startedAt: T }], 'fresh');
    expect((await monitor.evaluate(fresh, T + 5_000)).evaluations[0]).toMatchObject({
      policyVersion: 2,
      outcome: 'breached',
    });
  });
  test('stored results are not rewritten when policies change', async () => {
    const { registry, monitor } = setup();
    const done = wf([{ stage: 'submission', startedAt: T, completedAt: T + 9_000 }], 'w');
    await monitor.evaluate(done, T + 10_000);
    registry.register(policy({ version: 2, stages: { submission: { maxDurationMs: 1_000 } } }));
    await monitor.evaluate(done, T + 20_000);
    expect(monitor.history()).toMatchObject([
      { outcome: 'completed_within_sla', policyVersion: 1, expectedMs: 10_000 },
    ]);
  });
  test('breach and warning notifications fire once; failures do not interrupt evaluation', async () => {
    const { monitor, sent } = setup();
    const w = wf([{ stage: 'submission', startedAt: T }], 'a');
    await monitor.evaluate(w, T + 9_000);
    await monitor.evaluate(w, T + 9_500);
    const r = await monitor.evaluate(w, T + 20_000);
    await monitor.evaluate(w, T + 30_000);
    expect(r.newBreaches).toHaveLength(1);
    expect(sent).toEqual(['warning:a:v1', 'breach:a:v1']);
    const failing = new SlaMonitor(setup().registry, [
      {
        notify: () => {
          throw new Error('down');
        },
      },
    ]);
    await expect(failing.evaluate(w, T + 20_000)).resolves.toBeDefined();
    expect(failing.notificationFailures).toBe(1);
  });
  test('workflow types without an active policy are ignored', async () => {
    const { monitor } = setup();
    expect(
      await monitor.evaluate(wf([{ stage: 'submission', startedAt: T }], 'x', 'unknown'), T + 1e6),
    ).toEqual({ evaluations: [], newBreaches: [] });
  });
});

describe('historical analytics', () => {
  function ev(over: Partial<StageEvaluation>): StageEvaluation {
    return {
      workflowId: 'w',
      workflowType: 'payment',
      stage: 'submission',
      policyId: 'p',
      policyVersion: 1,
      outcome: 'completed_within_sla',
      expectedMs: 100,
      actualMs: 50,
      completed: true,
      evaluatedAt: T,
      ...over,
    };
  }
  const DAY = 86_400_000;
  const history: StageEvaluation[] = [
    ev({ actualMs: 10 }),
    ev({ actualMs: 20 }),
    ev({ actualMs: 30 }),
    ev({ outcome: 'completed_after_sla', actualMs: 200, evaluatedAt: T + 1000 }),
    ev({ outcome: 'completed_after_sla', actualMs: 300, evaluatedAt: T + DAY + 1 }),
    ev({ outcome: 'completed_after_sla', actualMs: 400, evaluatedAt: T + DAY + 2 }),
    ev({ outcome: 'not_evaluable', completed: false, actualMs: undefined, evaluatedAt: T + 5 }),
    ev({ workflowType: 'contract_call', outcome: 'completed_within_sla', actualMs: 5 }),
    ev({ outcome: 'approaching_deadline', completed: false, actualMs: 90 }),
  ];
  test('compliance percentage excludes not_evaluable and reports them separately', () => {
    const a = analyzeHistory(history, { fromMs: T });
    expect(a.overall).toMatchObject({ evaluated: 8, compliant: 5, breached: 3, notEvaluable: 1 });
    expect(a.overall.compliancePct).toBeCloseTo(62.5);
    expect(a.notEvaluable).toBe(1);
  });
  test('compares workflow types, finds recurring stages, buckets breach frequency', () => {
    const a = analyzeHistory(history, { fromMs: T, bucketMs: DAY });
    expect(a.byWorkflowType.contract_call.compliancePct).toBe(100);
    expect(a.byWorkflowType.payment.breached).toBe(3);
    expect(a.recurringStages).toEqual([{ stage: 'submission', breaches: 3 }]);
    expect(a.breachFrequency).toEqual([
      { startMs: T, count: 1 },
      { startMs: T + DAY, count: 2 },
    ]);
  });
  test('duration stats use completed runs only; windows filter', () => {
    const a = analyzeHistory(history, { fromMs: T });
    expect(a.duration).toMatchObject({ available: true, count: 7 });
    const narrow = analyzeHistory(history, { fromMs: T + DAY, toMs: T + 2 * DAY });
    expect(narrow.overall.evaluated).toBe(2);
    const empty = analyzeHistory([], { fromMs: T, toMs: T + 1 });
    expect(empty.overall.compliancePct).toBeNull();
    expect(empty.duration.available).toBe(false);
  });
});

describe('monitoring is separate from signing and submission', () => {
  test('no module imports the Stellar SDK or calls signing/submission APIs', async () => {
    const dir = path.join(__dirname, '..', 'examples', 'transaction-workflow-sla-monitor');
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) {
      const src = await fs.readFile(path.join(dir, f), 'utf8');
      expect(src).not.toMatch(/stellar-sdk/);
      expect(src).not.toMatch(/\.(sign|submitTransaction|sendTransaction|signAuthEntry)\s*\(/);
    }
  });
});
