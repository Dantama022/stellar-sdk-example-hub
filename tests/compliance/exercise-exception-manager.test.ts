import {
  ScheduleExceptionError,
  createApprovedScheduleException,
  evaluateExceptionsAsOf,
  evaluateScheduleTimeliness,
  resolveEffectiveDueDate,
} from '../../examples/compliance/exercise-exception-manager';
import {
  buildDefaultExercisePolicy,
  createExerciseDefinition,
} from '../../examples/compliance/exercise-policy';
import { generateExerciseSchedule } from '../../examples/compliance/exercise-scheduler';

describe('ISSUE-550 Exercise Exception Manager', () => {
  test('enforces reason/expiry rules, flags repeated extensions, and restores due date on expiry', () => {
    const policy = buildDefaultExercisePolicy({
      maxScheduleExtensions: 1,
      maxExceptionDurationDays: 30,
    });
    const ex = createExerciseDefinition({
      exerciseId: 'ex-exc',
      title: 'Exception Exercise',
      scenarioId: 'scenario-full-restore-happy',
      scopeDescription: 'Exception tracking',
      tier: 'critical',
      policy,
      owner: { ownerId: 'owner-1', name: 'Eve', role: 'platform_engineer' },
    });
    const schedule = generateExerciseSchedule(ex, policy, {
      startAt: '2026-11-01T10:00:00.000Z',
      occurrences: 1,
    })[0];

    expect(() =>
      createApprovedScheduleException(schedule, policy, [], {
        exceptionId: 'e-bad',
        reason: '',
        requestedBy: 'eve',
        requestedAt: '2026-10-30T10:00:00.000Z',
        approvedBy: 'carol',
        approvedAt: '2026-10-30T12:00:00.000Z',
        extendedDueAt: '2026-11-10T10:00:00.000Z',
        expiresAt: '2026-11-15T10:00:00.000Z',
      }),
    ).toThrow(ScheduleExceptionError);

    expect(() =>
      createApprovedScheduleException(schedule, policy, [], {
        exceptionId: 'e-toolong',
        reason: 'Too long',
        requestedBy: 'eve',
        requestedAt: '2026-10-30T10:00:00.000Z',
        approvedBy: 'carol',
        approvedAt: '2026-10-30T12:00:00.000Z',
        extendedDueAt: '2026-11-10T10:00:00.000Z',
        expiresAt: '2027-01-30T10:00:00.000Z',
      }),
    ).toThrow(ScheduleExceptionError);

    const first = createApprovedScheduleException(schedule, policy, [], {
      exceptionId: 'e-1',
      reason: 'Planned maintenance',
      requestedBy: 'eve',
      requestedAt: '2026-10-30T10:00:00.000Z',
      approvedBy: 'carol',
      approvedAt: '2026-10-30T12:00:00.000Z',
      extendedDueAt: '2026-11-15T10:00:00.000Z',
      expiresAt: '2026-11-20T10:00:00.000Z',
    });
    expect(first.record.policyModified).toBe(false);

    // While active, effective due date shifts without mutating original schedule.
    const activeDue = resolveEffectiveDueDate(schedule, [first.record], '2026-11-05T10:00:00.000Z');
    expect(activeDue.effectiveDueAt).toBe('2026-11-15T10:00:00.000Z');
    expect(schedule.dueAt).toBe('2026-11-01T12:00:00.000Z');

    // Second extension triggers repeated_schedule_extension warning.
    const second = createApprovedScheduleException(schedule, policy, [first.record], {
      exceptionId: 'e-2',
      reason: 'Additional delay',
      requestedBy: 'eve',
      requestedAt: '2026-11-14T10:00:00.000Z',
      approvedBy: 'carol',
      approvedAt: '2026-11-14T12:00:00.000Z',
      extendedDueAt: '2026-11-25T10:00:00.000Z',
      expiresAt: '2026-11-30T10:00:00.000Z',
    });
    expect(second.findings.some((f) => f.code === 'repeated_schedule_extension')).toBe(true);

    // After expiry, exceptions are marked expired and schedule becomes overdue.
    const expiredEval = evaluateExceptionsAsOf(
      [first.record, second.record],
      policy,
      '2026-12-05T10:00:00.000Z',
    );
    expect(expiredEval.expiredExceptionIds).toEqual(['e-1', 'e-2']);

    const timeliness = evaluateScheduleTimeliness(
      [schedule],
      [],
      expiredEval.exceptions,
      policy,
      '2026-12-05T10:00:00.000Z',
    );
    expect(timeliness.overdue.map((o) => o.scheduleId)).toEqual([schedule.scheduleId]);
  });
});