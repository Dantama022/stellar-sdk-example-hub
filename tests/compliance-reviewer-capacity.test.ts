import {
  AssignmentError,
  DEFAULT_WORKLOAD_CONFIG,
  MAX_UTILIZATION_PCT,
  ReviewAssignmentEngine,
  Reviewer,
  ReviewTask,
  calculateWorkload,
  evaluateEligibility,
  generateCapacityReport,
  isOverloaded,
  requiresSpecializedReview,
  runDemo,
  taskEffort,
} from '../examples/compliance-reviewer-capacity';

const NOW = '2026-12-01T09:00:00.000Z';

function reviewer(o: Partial<Reviewer> = {}): Reviewer {
  return {
    reviewerId: 'rev-a',
    role: 'analyst',
    categories: ['retention'],
    qualifications: [],
    capacityPoints: 10,
    maxActiveTasks: 5,
    availability: 'available',
    ...o,
  };
}

function task(o: Partial<ReviewTask> = {}): ReviewTask {
  return {
    taskId: 't-1',
    evidenceId: 'ev-1',
    category: 'retention',
    priority: 'medium',
    complexity: 1,
    estimatedEffortPoints: 2,
    requiredQualifications: [],
    deadline: '2026-12-10T00:00:00.000Z',
    ...o,
  };
}

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AssignmentError);
    expect((e as AssignmentError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe('workload calculation', () => {
  it('weights effort by complexity, not task count', () => {
    expect(
      taskEffort(task({ complexity: 1, estimatedEffortPoints: 4 }), DEFAULT_WORKLOAD_CONFIG),
    ).toBe(4);
    expect(
      taskEffort(task({ complexity: 5, estimatedEffortPoints: 4 }), DEFAULT_WORKLOAD_CONFIG),
    ).toBe(8);
  });

  it('rejects invalid workload estimates', () => {
    expectCode(
      () => taskEffort(task({ estimatedEffortPoints: 0 }), DEFAULT_WORKLOAD_CONFIG),
      'invalid_workload_estimate',
    );
    expectCode(
      () => taskEffort(task({ estimatedEffortPoints: NaN }), DEFAULT_WORKLOAD_CONFIG),
      'invalid_workload_estimate',
    );
    expectCode(
      () => taskEffort(task({ complexity: 6 }), DEFAULT_WORKLOAD_CONFIG),
      'invalid_workload_estimate',
    );
    expectCode(
      () => taskEffort(task({ deadline: 'nope' }), DEFAULT_WORKLOAD_CONFIG),
      'invalid_input',
    );
    expectCode(() => taskEffort(task({ taskId: ' ' }), DEFAULT_WORKLOAD_CONFIG), 'invalid_input');
  });

  it('computes effort, remaining capacity, priority load, overdue, deadline pressure and utilization', () => {
    const tasks = new Map<string, ReviewTask>([
      ['t-1', task({ taskId: 't-1', priority: 'high', deadline: '2026-11-30T00:00:00.000Z' })],
      ['t-2', task({ taskId: 't-2', priority: 'low', deadline: '2026-12-02T00:00:00.000Z' })],
      ['t-3', task({ taskId: 't-3', priority: 'critical', deadline: '2026-12-20T00:00:00.000Z' })],
    ]);
    const base = { reviewerId: 'rev-a', assignedAt: NOW, committedAtVersion: 1 };
    const w = calculateWorkload(
      reviewer(),
      [
        { ...base, assignmentId: '1', taskId: 't-1', status: 'active', effortPoints: 3 },
        { ...base, assignmentId: '2', taskId: 't-2', status: 'in_review', effortPoints: 2 },
        { ...base, assignmentId: '3', taskId: 't-3', status: 'active', effortPoints: 1 },
        { ...base, assignmentId: '4', taskId: 't-3', status: 'completed', effortPoints: 9 },
        { ...base, assignmentId: '5', taskId: 'unknown', status: 'active', effortPoints: 1 },
        {
          ...base,
          reviewerId: 'other',
          assignmentId: '6',
          taskId: 't-1',
          status: 'active',
          effortPoints: 5,
        },
      ],
      tasks,
      NOW,
      DEFAULT_WORKLOAD_CONFIG,
    );
    expect(w).toMatchObject({
      activeTasks: 4,
      totalEffort: 7,
      remainingCapacity: 3,
      highPriorityEffort: 4,
      overdueAssignments: 1,
      upcomingDeadlines: 1,
      utilizationPct: 70,
      overCapacity: false,
    });
  });

  it('caps utilization for zero-capacity reviewers so reports stay JSON-safe', () => {
    const tasks = new Map([['t-1', task()]]);
    const a = {
      assignmentId: '1',
      taskId: 't-1',
      reviewerId: 'rev-a',
      status: 'active' as const,
      effortPoints: 2,
      assignedAt: NOW,
      committedAtVersion: 1,
    };
    const w = calculateWorkload(
      reviewer({ capacityPoints: 0 }),
      [a],
      tasks,
      NOW,
      DEFAULT_WORKLOAD_CONFIG,
    );
    expect(w.utilizationPct).toBe(MAX_UTILIZATION_PCT);
    expect(w.overCapacity).toBe(true);
    expect(isOverloaded(w, DEFAULT_WORKLOAD_CONFIG)).toBe(true);
    expect(JSON.parse(JSON.stringify(w)).utilizationPct).toBe(MAX_UTILIZATION_PCT);
    expect(
      calculateWorkload(reviewer({ capacityPoints: 0 }), [], tasks, NOW, DEFAULT_WORKLOAD_CONFIG)
        .utilizationPct,
    ).toBe(0);
  });
});

describe('reviewer eligibility', () => {
  const empty = calculateWorkload(reviewer(), [], new Map(), NOW, DEFAULT_WORKLOAD_CONFIG);

  it('accepts a qualified available reviewer with an explanation', () => {
    const r = evaluateEligibility(reviewer(), task(), empty, 2, DEFAULT_WORKLOAD_CONFIG);
    expect(r.eligible).toBe(true);
    expect(r.reasons[0]).toMatch(/covers "retention"/);
  });

  it('notes limited availability without excluding', () => {
    const r = evaluateEligibility(
      reviewer({ availability: 'limited' }),
      task(),
      empty,
      2,
      DEFAULT_WORKLOAD_CONFIG,
    );
    expect(r.eligible).toBe(true);
    expect(r.reasons).toContain('availability is limited');
  });

  it('explains every ineligibility reason', () => {
    const cfg = {
      ...DEFAULT_WORKLOAD_CONFIG,
      categoryRequirements: {
        sanctions: { qualifications: ['sanctions-cert'], roles: ['specialist'] },
      },
    };
    const full = { ...empty, activeTasks: 5, remainingCapacity: 1 };
    const r = evaluateEligibility(
      reviewer({ availability: 'departed' }),
      task({ category: 'sanctions', requiredQualifications: ['aml'] }),
      full,
      2,
      cfg,
    );
    expect(r.eligible).toBe(false);
    expect(r.reasons).toEqual([
      'reviewer is departed',
      'does not cover category "sanctions"',
      'missing qualifications: aml, sanctions-cert',
      'role "analyst" not permitted for "sanctions" (needs specialist)',
      'at task limit (5/5)',
      'insufficient capacity (1 remaining < 2 needed)',
    ]);
  });

  it('identifies specialized review from task or category requirements', () => {
    const cfg = {
      ...DEFAULT_WORKLOAD_CONFIG,
      categoryRequirements: { sanctions: { roles: ['specialist'] } },
    };
    expect(requiresSpecializedReview(task(), cfg)).toBe(false);
    expect(requiresSpecializedReview(task({ requiredQualifications: ['aml'] }), cfg)).toBe(true);
    expect(requiresSpecializedReview(task({ category: 'sanctions' }), cfg)).toBe(true);
  });

  it('matches category-specific qualifications through the engine', () => {
    const e = new ReviewAssignmentEngine(
      { categoryRequirements: { sanctions: { qualifications: ['sanctions-cert'] } } },
      () => NOW,
    );
    e.addReviewer(reviewer({ reviewerId: 'rev-a', categories: ['sanctions'] }));
    e.addReviewer(
      reviewer({
        reviewerId: 'rev-b',
        categories: ['sanctions'],
        qualifications: ['sanctions-cert'],
      }),
    );
    e.addTask(task({ category: 'sanctions' }));
    expect(e.eligibility('t-1').map((x) => [x.reviewerId, x.eligible])).toEqual([
      ['rev-a', false],
      ['rev-b', true],
    ]);
    expectCode(() => e.assign('t-1', 'rev-a', { actorId: 'ops' }), 'ineligible_reviewer');
    expect(e.assign('t-1', 'rev-b', { actorId: 'ops' }).reviewerId).toBe('rev-b');
  });
});

describe('capacity limits', () => {
  it('blocks assignment beyond effort capacity and task cap', () => {
    const e = new ReviewAssignmentEngine({}, () => NOW);
    e.addReviewer(reviewer({ capacityPoints: 3, maxActiveTasks: 1 }));
    e.addTask(task({ taskId: 't-1', estimatedEffortPoints: 4 }));
    e.addTask(task({ taskId: 't-2', estimatedEffortPoints: 1 }));
    e.addTask(task({ taskId: 't-3', estimatedEffortPoints: 1 }));
    expectCode(() => e.assign('t-1', 'rev-a', { actorId: 'ops' }), 'capacity_exceeded');
    e.assign('t-2', 'rev-a', { actorId: 'ops' });
    expectCode(() => e.assign('t-3', 'rev-a', { actorId: 'ops' }), 'capacity_exceeded');
  });

  it('validates reviewers and rejects unknown ids and duplicates', () => {
    const e = new ReviewAssignmentEngine();
    expectCode(() => e.addReviewer(reviewer({ reviewerId: '' })), 'invalid_input');
    expectCode(() => e.addReviewer(reviewer({ capacityPoints: -1 })), 'invalid_input');
    expectCode(() => e.addReviewer(reviewer({ maxActiveTasks: 1.5 })), 'invalid_input');
    e.addReviewer(reviewer());
    expectCode(() => e.addReviewer(reviewer()), 'invalid_input');
    expectCode(() => e.getReviewer('nope'), 'not_found');
    expectCode(() => e.getTask('nope'), 'not_found');
    e.addTask(task());
    expectCode(() => e.addTask(task()), 'duplicate_assignment');
    expectCode(() => e.updateReviewer('rev-a', { capacityPoints: NaN }), 'invalid_input');
  });
});

describe('capacity report', () => {
  it('reports pending, capacity, overload, unassigned, bottlenecks, shortage and adjustments', () => {
    const e = new ReviewAssignmentEngine(
      { categoryRequirements: { sanctions: { qualifications: ['sanctions-cert'] } } },
      () => NOW,
    );
    e.addReviewer(reviewer({ reviewerId: 'rev-a', capacityPoints: 4 }));
    e.addReviewer(
      reviewer({
        reviewerId: 'rev-b',
        categories: ['sanctions'],
        qualifications: ['sanctions-cert'],
        capacityPoints: 2,
      }),
    );
    e.addReviewer(reviewer({ reviewerId: 'rev-off', availability: 'unavailable' }));
    e.addTask(
      task({ taskId: 't-1', estimatedEffortPoints: 4, deadline: '2026-11-30T00:00:00.000Z' }),
    );
    e.addTask(task({ taskId: 't-2', category: 'sanctions', estimatedEffortPoints: 3 }));
    e.addTask(task({ taskId: 't-3', estimatedEffortPoints: 1 }));
    e.addTask(task({ taskId: 't-4', estimatedEffortPoints: 1 }));
    e.assign('t-4', 'rev-a', { actorId: 'ops' });
    e.complete('t-4', 'rev-a');
    e.assign('t-1', 'rev-a', { actorId: 'ops' });
    e.updateReviewer('rev-a', { capacityPoints: 3 });

    const r = generateCapacityReport(e, NOW);
    expect(r.notice).toMatch(/not Stellar ledger state/);
    expect(r.totalPendingTasks).toBe(3);
    expect(r.totalCapacity).toBe(5);
    expect(r.availableCapacity).toBe(2);
    expect(r.overloadedReviewers).toEqual(['rev-a']);
    expect(r.unassignedTasks.map((u) => u.taskId)).toEqual(['t-2', 't-3']);
    expect(r.specializedBottlenecks).toEqual([
      {
        category: 'sanctions',
        pendingEffort: 3,
        eligibleReviewers: [],
        eligibleRemainingCapacity: 0,
      },
    ]);
    expect(r.predictedShortage).toEqual({
      unassignedEffort: 4,
      availableCapacity: 2,
      shortfall: 2,
    });
    expect(r.recommendedAdjustments).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Rebalance work away from rev-a/),
        expect.stringMatching(/qualified capacity for "sanctions"/),
        expect.stringMatching(/shortfall of 2/),
        expect.stringMatching(/rev-a has 1 overdue/),
      ]),
    );
    expect(JSON.stringify(r)).not.toMatch(/"ev-1"/);
  });

  it('runs the demo', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    runDemo();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
