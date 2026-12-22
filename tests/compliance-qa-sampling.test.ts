import {
  DEFAULT_INDEPENDENCE_RULES,
  InMemoryReviewDataSource,
  QaSamplingEngine,
  QaSamplingError,
  ReviewDataSource,
  ReviewRecord,
  SamplingConfig,
  allocateStrata,
  assignQaTasks,
  buildPopulation,
  completeQaTask,
  createSeededRng,
  exportSamplingRun,
  generateCoverageReport,
  reassignQaTask,
  resolveSampleSize,
  runDemo,
  syntheticReviews,
} from '../examples/compliance-qa-sampling';

const NOW = '2026-12-01T09:00:00.000Z';

function rec(id: string, o: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    reviewId: id,
    evidenceId: `ev-${id}`,
    reviewerId: 'rev-a',
    category: 'retention',
    outcome: 'approved_for_retention',
    policyId: 'pol',
    policyVersion: '1',
    riskClassification: 'low',
    completedAt: '2026-11-10T00:00:00.000Z',
    status: 'completed',
    ...o,
  };
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(QaSamplingError);
    return (e as QaSamplingError).code;
  }
  return 'no error';
}

function engine(records: ReviewRecord[] = syntheticReviews(40)): QaSamplingEngine {
  return new QaSamplingEngine(new InMemoryReviewDataSource(records), () => NOW);
}

const cfg = (o: Partial<SamplingConfig> = {}): SamplingConfig => ({
  runId: 'run-1',
  strategy: 'simple_random',
  seed: 42,
  sampleSize: 5,
  ...o,
});

describe('population construction', () => {
  it('filters ineligible records with reasons, groups counts and fingerprints', () => {
    const p = buildPopulation(
      [
        rec('r3'),
        rec('r1', { category: 'sanctions', riskClassification: 'high' }),
        rec('r2', { status: 'withdrawn' }),
        rec('r4', { status: 'invalidated' }),
        rec('r5', { status: 'incomplete' }),
        rec('r6', { completedAt: '2026-12-30T00:00:00.000Z' }),
        rec('r7', { riskClassification: undefined }),
        rec('r8', { category: 'other' }),
      ],
      {
        completedTo: '2026-11-30T00:00:00.000Z',
        categories: ['retention', 'sanctions'],
        requireRiskClassification: true,
      },
    );
    expect(p.records.map((r) => r.reviewId)).toEqual(['r1', 'r3']);
    expect(p.totalEligible).toBe(2);
    expect(p.excluded).toEqual([
      { reviewId: 'r2', reason: 'status withdrawn' },
      { reviewId: 'r4', reason: 'status invalidated' },
      { reviewId: 'r5', reason: 'status incomplete' },
      { reviewId: 'r6', reason: 'completed outside population window' },
      { reviewId: 'r7', reason: 'missing risk classification' },
      { reviewId: 'r8', reason: 'category other out of scope' },
    ]);
    expect(p.groups.category).toEqual({ sanctions: 1, retention: 1 });
    expect(p.groups.risk).toEqual({ high: 1, low: 1 });
    expect(p.groups.policyVersion).toEqual({ 'pol:1': 2 });
    expect(p.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(
      buildPopulation([rec('r3'), rec('r1', { category: 'sanctions', riskClassification: 'high' })])
        .fingerprint,
    ).toBe(p.fingerprint);
    expect(Object.isFrozen(p.records[0])).toBe(true);
  });

  it('rejects duplicate review ids and empty populations', () => {
    expect(code(() => buildPopulation([rec('r1'), rec('r1')]))).toBe('duplicate_review');
    expect(code(() => engine([rec('r1', { status: 'withdrawn' })]).execute(cfg()))).toBe(
      'empty_population',
    );
    expect(code(() => engine([]).execute(cfg()))).toBe('empty_population');
  });
});

describe('sample sizes and config', () => {
  it('validates size and proportion', () => {
    expect(resolveSampleSize(cfg({ sampleSize: 3 }), 10)).toBe(3);
    expect(resolveSampleSize(cfg({ sampleSize: undefined, proportion: 0.25 }), 10)).toBe(3);
    expect(resolveSampleSize(cfg({ sampleSize: undefined, proportion: 0.01 }), 10)).toBe(1);
    expect(code(() => resolveSampleSize(cfg({ sampleSize: 0 }), 10))).toBe('invalid_sample_size');
    expect(code(() => resolveSampleSize(cfg({ sampleSize: 2.5 }), 10))).toBe('invalid_sample_size');
    expect(code(() => resolveSampleSize(cfg({ sampleSize: undefined, proportion: 1.2 }), 10))).toBe(
      'invalid_sample_size',
    );
    expect(code(() => resolveSampleSize(cfg({ proportion: 0.5 }), 10))).toBe('incompatible_config');
    expect(code(() => resolveSampleSize(cfg({ sampleSize: undefined }), 10))).toBe(
      'incompatible_config',
    );
  });

  it('selects the whole population when the request exceeds it, and notes it', () => {
    const run = engine([rec('a'), rec('b'), rec('c')]).execute(cfg({ sampleSize: 10 }));
    expect(run.selected.map((s) => s.reviewId).sort()).toEqual(['a', 'b', 'c']);
    expect(run.notes[0]).toMatch(/Requested 10 but only 3 eligible/);
  });

  it('rejects invalid seeds and incompatible configurations', () => {
    const e = engine();
    for (const seed of [-1, 1.5, NaN, 2 ** 32])
      expect(code(() => e.execute(cfg({ seed })))).toBe('invalid_seed');
    expect(code(() => createSeededRng(-5))).toBe('invalid_seed');
    expect(code(() => e.execute(cfg({ stratifyBy: 'category' })))).toBe('incompatible_config');
    expect(code(() => e.execute(cfg({ strategy: 'stratified', targetFlags: ['escalated'] })))).toBe(
      'incompatible_config',
    );
    expect(code(() => e.execute(cfg({ strategy: 'bogus' as SamplingConfig['strategy'] })))).toBe(
      'incompatible_config',
    );
    expect(code(() => e.execute(cfg({ runId: '' })))).toBe('incompatible_config');
    expect(code(() => e.execute(cfg({ strategy: 'time_window' })))).toBe('incompatible_config');
    expect(
      code(() =>
        e.execute(
          cfg({ strategy: 'time_window', window: { from: '2026-12-01', to: '2026-11-01' } }),
        ),
      ),
    ).toBe('incompatible_config');
  });
});

describe('simple random sampling', () => {
  it('selects distinct records with rationale', () => {
    const run = engine().execute(cfg({ sampleSize: 8 }));
    const ids = run.selected.map((s) => s.reviewId);
    expect(new Set(ids).size).toBe(8);
    expect(run.selected[0].rationale).toMatch(/simple random draw 1 of 8 \(seed 42\)/);
    expect(run.tasks).toHaveLength(8);
    expect(run.tasks[0]).toMatchObject({ status: 'unassigned', runId: 'run-1' });
  });

  it('is reproducible with a fixed seed regardless of source order, and seed-sensitive', () => {
    const records = syntheticReviews(40);
    const a = engine(records).execute(cfg()).selected;
    const b = engine([...records].reverse()).execute(cfg()).selected;
    const c = engine(records).execute(cfg({ seed: 43 })).selected;
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
    const r1 = createSeededRng(7);
    const r2 = createSeededRng(7);
    const seq = [r1(), r1(), r1()];
    expect([r2(), r2(), r2()]).toEqual(seq);
    seq.forEach((x) => {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    });
  });

  it('reproduce() confirms identical selection and detects later population changes', () => {
    const src = new InMemoryReviewDataSource(syntheticReviews(20));
    const e = new QaSamplingEngine(src, () => NOW);
    e.execute(cfg());
    expect(e.reproduce('run-1')).toMatchObject({ identical: true, populationChanged: false });
    src.replace([...syntheticReviews(20), rec('rv-new')]);
    expect(e.reproduce('run-1').populationChanged).toBe(true);
    expect(e.reproduce('run-1').identical).toBe(false);
    src.replace([]);
    expect(e.reproduce('run-1')).toEqual({
      identical: false,
      populationChanged: true,
      selectedReviewIds: [],
    });
    expect(code(() => e.reproduce('nope'))).toBe('not_found');
  });

  it('rejects repeated execution of the same run id', () => {
    const e = engine();
    e.execute(cfg());
    expect(code(() => e.execute(cfg()))).toBe('duplicate_run');
    expect(e.listRuns()).toHaveLength(1);
  });

  it('detects population changes during execution', () => {
    let calls = 0;
    const flaky: ReviewDataSource = {
      listReviews: () =>
        calls++ === 0 ? [rec('a'), rec('b')] : [rec('a'), rec('b', { status: 'invalidated' })],
    };
    const e = new QaSamplingEngine(flaky, () => NOW);
    expect(code(() => e.execute(cfg()))).toBe('population_changed');
    expect(e.listRuns()).toHaveLength(0);
  });
});

describe('stratified and time-window sampling', () => {
  it('allocates proportionally with largest remainder', () => {
    expect([
      ...allocateStrata(
        new Map([
          ['a', 50],
          ['b', 30],
          ['c', 20],
        ]),
        10,
      ),
    ]).toEqual([
      ['a', 5],
      ['b', 3],
      ['c', 2],
    ]);
    expect([
      ...allocateStrata(
        new Map([
          ['a', 1],
          ['b', 1],
          ['c', 1],
        ]),
        2,
      ),
    ]).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 0],
    ]);
    expect([
      ...allocateStrata(
        new Map([
          ['a', 1],
          ['b', 9],
        ]),
        20,
      ),
    ]).toEqual([
      ['a', 1],
      ['b', 9],
    ]);
  });

  it('samples within each category stratum', () => {
    const records = [
      ...Array.from({ length: 6 }, (_, i) => rec(`ret-${i}`)),
      ...Array.from({ length: 3 }, (_, i) => rec(`san-${i}`, { category: 'sanctions' })),
      rec('arc-0', { category: 'archival' }),
    ];
    const run = engine(records).execute(
      cfg({ strategy: 'stratified', sampleSize: 5, stratifyBy: 'category' }),
    );
    const by = (s: string) => run.selected.filter((x) => x.stratum === `category:${s}`).length;
    expect([by('retention'), by('sanctions'), by('archival')]).toEqual([3, 1, 1]);
    expect(run.selected[0].rationale).toMatch(/stratified by category/);
    const byRisk = engine(records).execute(
      cfg({ runId: 'r2', strategy: 'stratified', sampleSize: 2, stratifyBy: 'risk' }),
    );
    expect(byRisk.selected.every((s) => s.stratum === 'risk:low')).toBe(true);
  });

  it('samples only inside the time window', () => {
    const records = [
      rec('in-1', { completedAt: '2026-11-05T00:00:00.000Z' }),
      rec('in-2', { completedAt: '2026-11-06T00:00:00.000Z' }),
      rec('out', { completedAt: '2026-10-01T00:00:00.000Z' }),
    ];
    const run = engine(records).execute(
      cfg({
        strategy: 'time_window',
        sampleSize: 3,
        window: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' },
      }),
    );
    expect(run.selected.map((s) => s.reviewId).sort()).toEqual(['in-1', 'in-2']);
    expect(run.notes[0]).toMatch(/only 2 record\(s\) qualified under time_window/);
  });
});

describe('QA assignment', () => {
  const rules = {
    ...DEFAULT_INDEPENDENCE_RULES,
    separateTeams: true,
    conflicts: { 'qa-x': ['rev-b'] },
    originalTeams: { 'rev-c': 'team-1' },
  };
  const records = [
    rec('a', { reviewerId: 'rev-a' }),
    rec('b', { reviewerId: 'rev-b' }),
    rec('c', { reviewerId: 'rev-c' }),
  ];

  it('assigns to independent reviewers and reports when none are eligible', () => {
    const run = engine(records).execute(cfg({ sampleSize: 3 }));
    const res = assignQaTasks(
      run,
      [{ reviewerId: 'rev-a' }, { reviewerId: 'qa-x', team: 'team-1' }],
      rules,
      'lead',
      NOW,
    );
    const byReview = Object.fromEntries(run.tasks.map((t) => [t.reviewId, t.qaReviewerId]));
    expect(byReview).toEqual({ a: 'qa-x', b: 'rev-a', c: 'rev-a' });
    expect(res.unassigned).toEqual([]);

    const run2 = engine(records).execute(cfg({ runId: 'run-2', sampleSize: 3 }));
    const res2 = assignQaTasks(
      run2,
      [{ reviewerId: 'rev-b' }, { reviewerId: 'qa-x', team: 'team-1' }],
      rules,
      'lead',
      NOW,
    );
    const blocked = res2.unassigned.find(
      (u) => u.taskId === run2.tasks.find((t) => t.reviewId === 'b')!.taskId,
    )!;
    expect(blocked.reason).toBe(
      'no independent reviewer: rev-b (cannot audit own original decision), qa-x (declared conflict with rev-b)',
    );
    expect(run2.tasks.find((t) => t.reviewId === 'c')!.qaReviewerId).toBe('rev-b');
    expect(
      assignQaTasks(engine(records).execute(cfg({ runId: 'run-3' })), [], rules, 'lead', NOW)
        .unassigned[0].reason,
    ).toBe('no QA reviewers supplied');
  });

  it('balances load across reviewers', () => {
    const run = engine(syntheticReviews(30)).execute(cfg({ sampleSize: 9 }));
    assignQaTasks(
      run,
      [{ reviewerId: 'qa-1' }, { reviewerId: 'qa-2' }, { reviewerId: 'qa-3' }],
      DEFAULT_INDEPENDENCE_RULES,
      'lead',
      NOW,
    );
    const counts = run.tasks.reduce<Record<string, number>>(
      (m, t) => ({ ...m, [t.qaReviewerId!]: (m[t.qaReviewerId!] ?? 0) + 1 }),
      {},
    );
    expect(counts).toEqual({ 'qa-1': 3, 'qa-2': 3, 'qa-3': 3 });
  });

  it('records reassignment and completion, enforcing independence', () => {
    const run = engine(records).execute(cfg({ sampleSize: 3 }));
    const t = run.tasks.find((x) => x.reviewId === 'a')!;
    expect(
      code(() =>
        reassignQaTask(
          run,
          t.taskId,
          { reviewerId: 'rev-a' },
          DEFAULT_INDEPENDENCE_RULES,
          'x',
          'lead',
          NOW,
        ),
      ),
    ).toBe('insufficient_independent_reviewers');
    expect(code(() => completeQaTask(run, t.taskId, 'lead', NOW))).toBe('invalid_transition');
    reassignQaTask(
      run,
      t.taskId,
      { reviewerId: 'qa-1' },
      DEFAULT_INDEPENDENCE_RULES,
      'initial',
      'lead',
      NOW,
    );
    reassignQaTask(
      run,
      t.taskId,
      { reviewerId: 'qa-2' },
      DEFAULT_INDEPENDENCE_RULES,
      'qa-1 on leave',
      'lead',
      NOW,
    );
    completeQaTask(run, t.taskId, 'qa-2', NOW);
    expect(t.events.map((e) => [e.action, e.qaReviewerId ?? null])).toEqual([
      ['created', null],
      ['assigned', 'qa-1'],
      ['reassigned', 'qa-2'],
      ['completed', 'qa-2'],
    ]);
    expect(t.events[2].reason).toBe('from qa-1: qa-1 on leave');
    expect(
      code(() =>
        reassignQaTask(
          run,
          t.taskId,
          { reviewerId: 'qa-3' },
          DEFAULT_INDEPENDENCE_RULES,
          'x',
          'lead',
          NOW,
        ),
      ),
    ).toBe('invalid_transition');
    expect(code(() => completeQaTask(run, 'nope', 'lead', NOW))).toBe('not_found');
  });

  it('allows self-audit only when independence is not required', () => {
    const run = engine([rec('a', { reviewerId: 'rev-a' })]).execute(cfg({ sampleSize: 1 }));
    assignQaTasks(
      run,
      [{ reviewerId: 'rev-a' }],
      { ...DEFAULT_INDEPENDENCE_RULES, requireIndependence: false },
      'lead',
      NOW,
    );
    expect(run.tasks[0].qaReviewerId).toBe('rev-a');
  });
});

describe('coverage report and export', () => {
  it('reports coverage, uncovered groups and QA status, and exports an auditable run', () => {
    const records = [
      rec('a', { riskClassification: 'high' }),
      rec('b'),
      rec('c', { category: 'sanctions', reviewerId: 'rev-b' }),
      rec('d'),
    ];
    const e = engine(records);
    const run = e.execute(cfg({ strategy: 'stratified', sampleSize: 2, stratifyBy: 'category' }));
    assignQaTasks(run, [{ reviewerId: 'qa-1' }], DEFAULT_INDEPENDENCE_RULES, 'lead', NOW);
    completeQaTask(run, run.tasks[0].taskId, 'qa-1', NOW);
    const r = generateCoverageReport(run, NOW);
    expect(r).toMatchObject({
      totalEligible: 4,
      totalSelected: 2,
      coveragePct: 50,
      statisticallyRepresentative: true,
      qaStatus: { unassigned: 0, assigned: 1, completed: 1 },
    });
    // 3:1 split of 2 gives 1.5/0.5; the remainder tie goes to "retention", leaving sanctions uncovered.
    expect(r.byCategory).toEqual({
      retention: { eligible: 3, selected: 2 },
      sanctions: { eligible: 1, selected: 0 },
    });
    expect(r.byReviewer['rev-b']).toEqual({ eligible: 1, selected: 0 });
    expect(r.uncoveredGroups).toContain('category:sanctions');
    expect(r.notice).toMatch(/not thereby concluded compliant/);

    const x = exportSamplingRun(run);
    expect(x).toMatchObject({
      runId: 'run-1',
      seed: 42,
      strategy: 'stratified',
      executedAt: NOW,
      requestedSize: 2,
      qaCompletion: { completed: 1, total: 2 },
    });
    expect(x.configuration).toEqual(run.config);
    expect(x.populationDefinition.fingerprint).toBe(run.population.fingerprint);
    expect(x.selectedReviewIds).toHaveLength(2);
    expect(x.assignments[0].events.length).toBeGreaterThan(1);
    expect(JSON.stringify(x)).not.toMatch(/"ev-a"/);
  });

  it('marks risk-weighted coverage as not representative and lists uncovered groups', () => {
    const run = engine([
      rec('a', { riskClassification: 'critical' }),
      rec('b', { riskClassification: 'low', category: 'x' }),
    ]).execute(
      cfg({
        strategy: 'risk_weighted',
        sampleSize: 1,
        riskWeights: {
          classification: { low: 0, medium: 0, high: 0, critical: 1 },
          indicators: {
            reviewerDisagreement: 0,
            policyConflict: 0,
            missingDocumentation: 0,
            previousQaFailure: 0,
            complexDecision: 0,
          },
        },
      }),
    );
    const r = generateCoverageReport(run, NOW);
    expect(r.statisticallyRepresentative).toBe(false);
    expect(r.uncoveredGroups).toEqual(['category:x', 'risk:low']);
    expect(run.notes.some((n) => /not treat it as a representative/.test(n))).toBe(true);
  });

  it('runs the demo', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    runDemo();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
