import { addMonthsInTimeZone } from '../../examples/compliance/exercise-governance-types';
import {
  buildDefaultExercisePolicy,
  createExerciseDefinition,
} from '../../examples/compliance/exercise-policy';
import {
  adjustScheduleWindow,
  calculateNextDueDate,
  detectScheduleConflicts,
  findApproachingDueSchedules,
  generateExerciseSchedule,
} from '../../examples/compliance/exercise-scheduler';

describe('ISSUE-550 Exercise Scheduler', () => {
  test('generates quarterly schedules with month-end clamping and DST-aware timezone math', () => {
    // Jan 31 + 1 month clamps to Feb 28 (non-leap year 2026) and Feb 29 (leap year 2028).
    expect(addMonthsInTimeZone('2026-01-31T12:00:00.000Z', 1, 'UTC')).toBe(
      '2026-02-28T12:00:00.000Z',
    );
    expect(addMonthsInTimeZone('2028-01-31T12:00:00.000Z', 1, 'UTC')).toBe(
      '2028-02-29T12:00:00.000Z',
    );

    // DST transition in America/New_York: 09:00 EST (14:00Z) in Feb -> 09:00 EDT (13:00Z) in May.
    const nextQuarter = calculateNextDueDate(
      '2026-02-15T14:00:00.000Z',
      'quarterly',
      'America/New_York',
    );
    expect(nextQuarter).toBe('2026-05-15T13:00:00.000Z');

    const policy = buildDefaultExercisePolicy({ timezone: 'UTC' });
    const ex = createExerciseDefinition({
      exerciseId: 'ex-q',
      title: 'Q Drill',
      scenarioId: 'scenario-full-restore-happy',
      scopeDescription: 'Quarterly schedule',
      tier: 'critical',
      policy,
      owner: { ownerId: 'u1', name: 'Alice', role: 'dr_lead' },
    });

    const schedules = generateExerciseSchedule(ex, policy, {
      startAt: '2026-01-15T10:00:00.000Z',
      occurrences: 4,
      windowDurationHours: 2,
    });
    expect(schedules).toHaveLength(4);
    expect(schedules[1].windowStartAt).toBe('2026-04-15T10:00:00.000Z');
    expect(schedules[3].windowStartAt).toBe('2026-10-15T10:00:00.000Z');

    const approaching = findApproachingDueSchedules(schedules, '2026-04-05T10:00:00.000Z', 14);
    expect(approaching.map((s) => s.scheduleId)).toEqual([schedules[1].scheduleId]);
  });

  test('detects overlapping windows, owner conflicts, dataset overlap, and tracks adjustments', () => {
    const policy = buildDefaultExercisePolicy();
    const owner = { ownerId: 'owner-shared', name: 'Bob', role: 'platform_engineer' };
    const exA = createExerciseDefinition({
      exerciseId: 'ex-a',
      title: 'A',
      scenarioId: 'scenario-full-restore-happy',
      targetDatasetIds: ['ds-evidence'],
      scopeDescription: 'A',
      tier: 'critical',
      policy,
      owner,
    });
    const exB = createExerciseDefinition({
      exerciseId: 'ex-b',
      title: 'B',
      scenarioId: 'scenario-full-restore-happy',
      targetDatasetIds: ['ds-evidence'],
      scopeDescription: 'B',
      tier: 'high',
      policy,
      owner,
    });

    const schA = generateExerciseSchedule(exA, policy, {
      startAt: '2026-06-01T10:00:00.000Z',
      occurrences: 1,
      windowDurationHours: 3,
    })[0];
    const schB = generateExerciseSchedule(exB, policy, {
      startAt: '2026-06-01T12:00:00.000Z',
      occurrences: 1,
      windowDurationHours: 2,
    })[0];

    const conflicts = detectScheduleConflicts([schA, schB], [exA, exB]);
    expect(conflicts.some((c) => c.type === 'window_overlap')).toBe(true);
    expect(conflicts.some((c) => c.type === 'owner_conflict')).toBe(true);
    expect(conflicts.some((c) => c.type === 'dataset_overlap')).toBe(true);

    const moved = adjustScheduleWindow(schB, {
      newWindowStartAt: '2026-06-02T10:00:00.000Z',
      newWindowEndAt: '2026-06-02T12:00:00.000Z',
      changedBy: 'alice',
      changedAt: '2026-05-20T09:00:00.000Z',
      reason: 'Resolve overlap with ex-a',
    });
    expect(moved.changeHistory).toHaveLength(1);
    expect(detectScheduleConflicts([schA, moved], [exA, exB])).toHaveLength(0);
  });
});