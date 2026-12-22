import {
  AssignmentError,
  DEFAULT_WORKLOAD_CONFIG,
  ReviewAssignmentEngine,
  Reviewer,
  ReviewTask,
  StrategyName,
  WorkloadConfig,
  orderTasks,
  selectReviewer,
} from '../examples/compliance-reviewer-capacity';

const NOW = '2026-12-01T09:00:00.000Z';

function reviewer(id: string, o: Partial<Reviewer> = {}): Reviewer {
  return {
    reviewerId: id,
    role: 'analyst',
    categories: ['retention'],
    qualifications: [],
    capacityPoints: 10,
    maxActiveTasks: 10,
    availability: 'available',
    ...o,
  };
}
function task(id: string, o: Partial<ReviewTask> = {}): ReviewTask {
  return {
    taskId: id,
    evidenceId: `ev-${id}`,
    category: 'retention',
    priority: 'medium',
    complexity: 1,
    estimatedEffortPoints: 1,
    requiredQualifications: [],
    deadline: '2026-12-20T00:00:00.000Z',
    ...o,
  };
}
function engine(
  cfg: Partial<WorkloadConfig> = {},
  reviewers: Reviewer[] = [reviewer('rev-a'), reviewer('rev-b')],
): ReviewAssignmentEngine {
  const e = new ReviewAssignmentEngine(cfg, () => NOW);
  reviewers.forEach((r) => e.addReviewer(r));
  return e;
}
function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AssignmentError);
    return (e as AssignmentError).code;
  }
  return 'no error';
}

describe('balancing strategies', () => {
  it('least_loaded picks the lowest utilization and explains why', () => {
    const e = engine();
    e.addTask(task('t-0', { estimatedEffortPoints: 3 }));
    e.assign('t-0', 'rev-a', { actorId: 'ops' });
    e.addTask(task('t-1'));
    const rec = e.recommend('t-1', 'least_loaded');
    expect(rec.reviewerId).toBe('rev-b');
    expect(rec.explanation[0]).toMatch(/lowest utilization \(0%\)/);
    expect(rec.candidates).toHaveLength(2);
  });

  it('breaks ties deterministically by reviewer id', () => {
    const e = engine({}, [reviewer('rev-z'), reviewer('rev-a')]);
    e.addTask(task('t-1'));
    expect(e.recommend('t-1', 'least_loaded').reviewerId).toBe('rev-a');
  });

  it('plan spreads effort and never mutates state', () => {
    const e = engine();
    ['t-1', 't-2', 't-3', 't-4'].forEach((id) => e.addTask(task(id, { estimatedEffortPoints: 2 })));
    const v = e.getVersion();
    const plan = e.plan('least_loaded');
    expect(plan.recommendations.map((r) => r.reviewerId)).toEqual([
      'rev-a',
      'rev-b',
      'rev-a',
      'rev-b',
    ]);
    expect(e.getVersion()).toBe(v);
    expect(e.getAssignments()).toHaveLength(0);
    expect(e.plan('least_loaded')).toEqual(plan);
  });

  it('priority_aware gives high-priority work to the reviewer carrying the least of it', () => {
    const e = engine();
    e.addTask(task('hp-0', { priority: 'critical', estimatedEffortPoints: 1 }));
    e.addTask(task('lp-0', { priority: 'low', estimatedEffortPoints: 4 }));
    e.assign('hp-0', 'rev-a', { actorId: 'ops' });
    e.assign('lp-0', 'rev-b', { actorId: 'ops' });
    e.addTask(task('hp-1', { priority: 'high' }));
    e.addTask(task('lp-1', { priority: 'low' }));
    const rec = e.recommend('hp-1', 'priority_aware');
    expect(rec.reviewerId).toBe('rev-b');
    expect(rec.explanation[0]).toMatch(/least high-priority effort/);
    expect(e.recommend('hp-1', 'least_loaded').reviewerId).toBe('rev-a');
    expect(e.recommend('lp-1', 'priority_aware').explanation[0]).toMatch(/lowest utilization/);
  });

  it('priority_aware and deadline_aware order batch work differently', () => {
    const ts = [
      task('a', { priority: 'low', deadline: '2026-12-02T00:00:00.000Z' }),
      task('b', { priority: 'critical', deadline: '2026-12-09T00:00:00.000Z' }),
      task('c', { priority: 'critical', deadline: '2026-12-05T00:00:00.000Z' }),
    ];
    expect(orderTasks(ts, 'priority_aware').map((t) => t.taskId)).toEqual(['c', 'b', 'a']);
    expect(orderTasks(ts, 'deadline_aware').map((t) => t.taskId)).toEqual(['a', 'c', 'b']);
  });

  it('deadline_aware avoids reviewers with near-deadline or overdue work', () => {
    const e = engine();
    e.addTask(task('due-soon', { deadline: '2026-12-01T20:00:00.000Z', estimatedEffortPoints: 1 }));
    e.addTask(task('big', { estimatedEffortPoints: 5 }));
    e.assign('due-soon', 'rev-a', { actorId: 'ops' });
    e.assign('big', 'rev-b', { actorId: 'ops' });
    e.addTask(task('t-new'));
    expect(e.recommend('t-new', 'least_loaded').reviewerId).toBe('rev-a');
    const rec = e.recommend('t-new', 'deadline_aware');
    expect(rec.reviewerId).toBe('rev-b');
    expect(rec.explanation[0]).toMatch(/fewest overdue\/near-deadline/);
  });

  it('category_based prefers reviewers whose primary category matches', () => {
    const e = engine({}, [
      reviewer('rev-a', { categories: ['archival', 'retention'] }),
      reviewer('rev-b', { categories: ['retention'], capacityPoints: 2 }),
    ]);
    e.addTask(task('t-0'));
    e.assign('t-0', 'rev-b', { actorId: 'ops' });
    e.addTask(task('t-1'));
    expect(e.recommend('t-1', 'category_based').reviewerId).toBe('rev-b');
    e.addTask(task('t-2', { category: 'archival' }));
    expect(e.recommend('t-2', 'category_based').explanation[0]).toMatch(
      /primary category is "archival"/,
    );
    const fallback = selectReviewer(
      'category_based',
      task('x', { category: 'retention' }),
      [
        {
          reviewer: reviewer('rev-q', { categories: ['other', 'retention'] }),
          workload: e.workload('rev-a'),
        },
      ],
      1,
      DEFAULT_WORKLOAD_CONFIG,
    );
    expect(fallback?.explanation).toMatch(/no primary "retention" reviewer/);
  });

  it('capacity_constrained uses best fit to keep large capacity free', () => {
    const e = engine({}, [
      reviewer('rev-big', { capacityPoints: 20 }),
      reviewer('rev-small', { capacityPoints: 3 }),
    ]);
    e.addTask(task('t-1', { estimatedEffortPoints: 3 }));
    const rec = e.recommend('t-1', 'capacity_constrained');
    expect(rec.reviewerId).toBe('rev-small');
    expect(rec.explanation[0]).toMatch(/best capacity fit \(0 points left/);
  });

  it('weighted combines utilization, high-priority share and deadline pressure', () => {
    const e = engine({ strategyWeights: { utilization: 0, highPriority: 1, deadlinePressure: 0 } });
    e.addTask(task('hp', { priority: 'high', estimatedEffortPoints: 1 }));
    e.addTask(task('lp', { priority: 'low', estimatedEffortPoints: 5 }));
    e.assign('hp', 'rev-a', { actorId: 'ops' });
    e.assign('lp', 'rev-b', { actorId: 'ops' });
    e.addTask(task('t'));
    const rec = e.recommend('t', 'weighted');
    expect(rec.reviewerId).toBe('rev-b');
    expect(rec.explanation[0]).toMatch(/weighted workload score \(0\)/);
  });

  it.each<StrategyName>([
    'least_loaded',
    'weighted',
    'priority_aware',
    'deadline_aware',
    'category_based',
    'capacity_constrained',
  ])('%s returns null with no candidates', (s) =>
    expect(selectReviewer(s, task('t'), [], 1, DEFAULT_WORKLOAD_CONFIG)).toBeNull(),
  );
});

describe('assignment safeguards', () => {
  it('reports no eligible reviewer with per-reviewer reasons', () => {
    const e = engine();
    e.addTask(task('t-1', { category: 'sanctions' }));
    const rec = e.recommend('t-1', 'least_loaded');
    expect(rec.reviewerId).toBeNull();
    expect(rec.explanation).toEqual([
      'no eligible reviewer',
      'rev-a: does not cover category "sanctions"',
      'rev-b: does not cover category "sanctions"',
    ]);
    expect(code(() => e.commit(rec, { actorId: 'ops' }))).toBe('no_eligible_reviewer');
    expect(e.plan('least_loaded').unassignable).toEqual([
      { taskId: 't-1', reasons: rec.explanation.slice(1) },
    ]);
  });

  it('reports all reviewers at capacity', () => {
    const e = engine({}, [reviewer('rev-a', { capacityPoints: 1 })]);
    e.addTask(task('t-1'));
    e.addTask(task('t-2'));
    const plan = e.plan('least_loaded');
    expect(plan.recommendations).toHaveLength(1);
    expect(plan.unassignable[0].reasons[0]).toMatch(/insufficient capacity/);
  });

  it('prevents duplicate assignment', () => {
    const e = engine();
    e.addTask(task('t-1'));
    e.assign('t-1', 'rev-a', { actorId: 'ops' });
    expect(code(() => e.assign('t-1', 'rev-b', { actorId: 'ops' }))).toBe('duplicate_assignment');
  });

  it('detects concurrent assignment attempts from the same snapshot', () => {
    const e = engine();
    e.addTask(task('t-1'));
    const first = e.recommend('t-1', 'least_loaded');
    const second = { ...first, reviewerId: 'rev-b' };
    e.commit(first, { actorId: 'worker-1' });
    expect(code(() => e.commit(second, { actorId: 'worker-2' }))).toBe('concurrent_assignment');
    expect(e.getAssignments()).toHaveLength(1);
  });

  it('re-evaluates stale recommendations and rejects them in strict mode', () => {
    const lax = engine({}, [reviewer('rev-a', { capacityPoints: 2 })]);
    lax.addTask(task('t-1'));
    lax.addTask(task('t-2'));
    const plan = lax.plan('least_loaded');
    plan.recommendations.forEach((r) => lax.commit(r, { actorId: 'ops' }));
    expect(lax.getAssignments()).toHaveLength(2);

    const strict = engine({ rejectStaleRecommendations: true });
    strict.addTask(task('t-1'));
    strict.addTask(task('t-2'));
    const [a, b] = strict.plan('least_loaded').recommendations;
    strict.commit(a, { actorId: 'ops' });
    expect(code(() => strict.commit(b, { actorId: 'ops' }))).toBe('stale_workload');
  });

  it('re-checks capacity at commit when workload changed after recommending', () => {
    const e = engine({}, [reviewer('rev-a', { capacityPoints: 2 })]);
    e.addTask(task('t-1', { estimatedEffortPoints: 2 }));
    e.addTask(task('t-2', { estimatedEffortPoints: 2 }));
    const r1 = e.recommend('t-1', 'least_loaded');
    const r2 = e.recommend('t-2', 'least_loaded');
    e.commit(r1, { actorId: 'ops' });
    expect(code(() => e.commit(r2, { actorId: 'ops' }))).toBe('capacity_exceeded');
  });

  it('fails when the reviewer becomes unavailable during assignment', () => {
    const e = engine();
    e.addTask(task('t-1'));
    const rec = e.recommend('t-1', 'least_loaded');
    e.updateReviewer(rec.reviewerId!, { availability: 'unavailable' });
    expect(code(() => e.commit(rec, { actorId: 'ops' }))).toBe('reviewer_unavailable');
  });

  it('requires explicit approval from an independent approver', () => {
    const e = engine({ requireApproval: true, approvers: ['lead', 'rev-a'] });
    e.addTask(task('t-1'));
    const rec = { ...e.recommend('t-1', 'least_loaded'), reviewerId: 'rev-a' };
    expect(code(() => e.commit(rec, { actorId: 'ops' }))).toBe('approval_required');
    expect(code(() => e.commit(rec, { actorId: 'ops', approverId: 'mallory' }))).toBe(
      'approval_failed',
    );
    expect(code(() => e.commit(rec, { actorId: 'ops', approverId: 'rev-a' }))).toBe(
      'approval_failed',
    );
    const a = e.commit(rec, { actorId: 'ops', approverId: 'lead' });
    expect(a.approvedBy).toBe('lead');
    expect(e.getHistory('t-1')[0]).toMatchObject({
      action: 'assigned',
      approvedBy: 'lead',
      actorId: 'ops',
    });
  });
});

describe('reassignment and capacity recovery', () => {
  it('reassigns with a reason and preserves history', () => {
    const e = engine();
    e.addTask(task('t-1'));
    e.assign('t-1', 'rev-a', { actorId: 'ops', reason: 'manual' });
    expect(code(() => e.reassign('t-1', { actorId: 'ops', reason: ' ' }))).toBe('invalid_input');
    expect(
      code(() => e.reassign('t-1', { actorId: 'ops', reason: 'x', toReviewerId: 'rev-a' })),
    ).toBe('duplicate_assignment');
    const moved = e.reassign('t-1', { actorId: 'lead', reason: 'leave planned' });
    expect(moved.reviewerId).toBe('rev-b');
    expect(e.getAssignments().map((a) => [a.reviewerId, a.status])).toEqual([
      ['rev-a', 'reassigned'],
      ['rev-b', 'active'],
    ]);
    expect(e.getHistory('t-1').map((h) => [h.action, h.reviewerId, h.reason])).toEqual([
      ['assigned', 'rev-a', 'manual'],
      ['reassigned', 'rev-b', 'from rev-a: leave planned'],
    ]);
  });

  it('does not silently reassign a task under active review', () => {
    const e = engine();
    e.addTask(task('t-1'));
    e.assign('t-1', 'rev-a', { actorId: 'ops' });
    e.startReview('t-1', 'rev-a');
    expect(code(() => e.reassign('t-1', { actorId: 'ops', reason: 'x' }))).toBe('active_review');
    expect(
      e.reassign('t-1', { actorId: 'lead', reason: 'escalation', confirmActiveReview: true })
        .reviewerId,
    ).toBe('rev-b');
  });

  it('fails reassignment when nobody else is eligible, and for unknown/closed tasks', () => {
    const e = engine({}, [reviewer('rev-a')]);
    e.addTask(task('t-1'));
    expect(code(() => e.reassign('t-1', { actorId: 'ops', reason: 'x' }))).toBe('not_found');
    e.assign('t-1', 'rev-a', { actorId: 'ops' });
    expect(code(() => e.reassign('t-1', { actorId: 'ops', reason: 'x' }))).toBe(
      'no_eligible_reviewer',
    );
    e.complete('t-1', 'rev-a');
    expect(code(() => e.startReview('t-1', 'rev-a'))).toBe('not_found');
  });

  it('recovers work from an unavailable reviewer, skips active reviews, and reports unassignable work', () => {
    const e = engine({}, [reviewer('rev-a'), reviewer('rev-b', { capacityPoints: 1 })]);
    e.addTask(task('t-1'));
    e.addTask(task('t-2'));
    e.addTask(task('t-3'));
    ['t-1', 't-2', 't-3'].forEach((id) => e.assign(id, 'rev-a', { actorId: 'ops' }));
    e.startReview('t-3', 'rev-a');
    e.updateReviewer('rev-a', { availability: 'departed' });
    const res = e.recoverCapacity('ops');
    expect(res.reassigned).toEqual([{ taskId: 't-1', from: 'rev-a', to: 'rev-b' }]);
    expect(res.skippedActiveReview).toEqual([{ taskId: 't-3', reviewerId: 'rev-a' }]);
    expect(res.unassigned.map((u) => u.taskId)).toEqual(['t-2']);
    expect(e.getHistory('t-2').at(-1)).toMatchObject({ action: 'released' });
    expect(e.unassignedTasks().map((u) => u.taskId)).toEqual(['t-2']);
  });

  it('redistributes after a capacity cut until the reviewer is no longer overloaded', () => {
    const e = engine();
    ['t-1', 't-2', 't-3', 't-4'].forEach((id) => {
      e.addTask(task(id, { estimatedEffortPoints: 2 }));
      e.assign(id, 'rev-a', { actorId: 'ops' });
    });
    e.updateReviewer('rev-a', { capacityPoints: 5 });
    const res = e.recoverCapacity('ops', 'least_loaded');
    expect(res.reassigned).toEqual([
      { taskId: 't-1', from: 'rev-a', to: 'rev-b' },
      { taskId: 't-2', from: 'rev-a', to: 'rev-b' },
    ]);
    expect(e.workload('rev-a')).toMatchObject({ utilizationPct: 80, overCapacity: false });
  });
});
