/**
 * Manages overdue exercise detection, time-bounded schedule exceptions,
 * expiry tracking, and repeated extension monitoring. Exceptions never silently
 * mutate underlying exercise policies (ISSUE-550).
 */
import { parseTimestampMs } from './dr-readiness-types';
import {
  CompletionVerificationResult,
  ExercisePolicy,
  GovernanceFinding,
  ScheduleExceptionRecord,
  ScheduleTimelinessRecord,
  ScheduledExercise,
} from './exercise-governance-types';

export class ScheduleExceptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScheduleExceptionError';
  }
}

export interface CreateScheduleExceptionInput {
  exceptionId: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy: string;
  approvedAt: string;
  extendedDueAt: string;
  expiresAt: string;
}

/**
 * Records an approved time-bounded schedule exception without modifying
 * the underlying ExercisePolicy or original schedule due date.
 */
export function createApprovedScheduleException(
  schedule: ScheduledExercise,
  policy: ExercisePolicy,
  existingExceptions: readonly ScheduleExceptionRecord[],
  input: CreateScheduleExceptionInput,
): { record: ScheduleExceptionRecord; findings: GovernanceFinding[] } {
  if (!policy.allowExceptions) {
    throw new ScheduleExceptionError(
      `Policy "${policy.policyId}" does not allow schedule exceptions.`,
    );
  }
  if (!input.reason?.trim()) {
    throw new ScheduleExceptionError('Schedule exception requires an explicit reason.');
  }
  if (!input.requestedBy?.trim() || !input.approvedBy?.trim()) {
    throw new ScheduleExceptionError(
      'Approved schedule exception requires both requestedBy and approvedBy.',
    );
  }

  const reqMs = parseTimestampMs(input.requestedAt);
  const aprMs = parseTimestampMs(input.approvedAt);
  const origDueMs = parseTimestampMs(schedule.dueAt);
  const extDueMs = parseTimestampMs(input.extendedDueAt);
  const expMs = parseTimestampMs(input.expiresAt);

  if (expMs <= reqMs) {
    throw new ScheduleExceptionError('Exception expiresAt must be strictly after requestedAt.');
  }
  if (extDueMs < origDueMs) {
    throw new ScheduleExceptionError('extendedDueAt cannot precede the original schedule dueAt.');
  }
  if (extDueMs > expMs) {
    throw new ScheduleExceptionError('extendedDueAt must not exceed exception expiresAt.');
  }

  const durationDays = (expMs - reqMs) / (86400 * 1000);
  if (durationDays > policy.maxExceptionDurationDays) {
    throw new ScheduleExceptionError(
      `Exception duration (${Math.round(durationDays * 10) / 10} days) exceeds policy max ` +
        `of ${policy.maxExceptionDurationDays} days.`,
    );
  }

  const priorCount = existingExceptions.filter(
    (ex) =>
      ex.exerciseId === schedule.exerciseId &&
      (ex.status === 'approved' || ex.status === 'expired'),
  ).length;

  const findings: GovernanceFinding[] = [];
  if (priorCount + 1 > policy.maxScheduleExtensions) {
    findings.push({
      findingId: `exc-repeat-${input.exceptionId}`,
      code: 'repeated_schedule_extension',
      category: 'exception',
      severity: 'high',
      exerciseId: schedule.exerciseId,
      scheduleId: schedule.scheduleId,
      message:
        `Exercise "${schedule.exerciseId}" now has ${priorCount + 1} recorded exception(s), ` +
        `exceeding policy threshold ${policy.maxScheduleExtensions}.`,
      recommendedAction: 'Escalate recurring deferrals and lock a firm execution date.',
    });
  } else if (priorCount > 0) {
    findings.push({
      findingId: `exc-multi-${input.exceptionId}`,
      code: 'multiple_extensions_observed',
      category: 'exception',
      severity: 'medium',
      exerciseId: schedule.exerciseId,
      scheduleId: schedule.scheduleId,
      message: `Exercise "${schedule.exerciseId}" has multiple recorded extensions (${priorCount + 1}).`,
      recommendedAction: 'Review root causes behind repeated exercise rescheduling.',
    });
  }

  const record: ScheduleExceptionRecord = {
    exceptionId: input.exceptionId,
    scheduleId: schedule.scheduleId,
    exerciseId: schedule.exerciseId,
    policyId: policy.policyId,
    reason: input.reason,
    requestedBy: input.requestedBy,
    requestedAt: new Date(reqMs).toISOString(),
    approvedBy: input.approvedBy,
    approvedAt: new Date(aprMs).toISOString(),
    status: 'approved',
    originalDueAt: schedule.dueAt,
    extendedDueAt: new Date(extDueMs).toISOString(),
    expiresAt: new Date(expMs).toISOString(),
    policyModified: false,
    history: [
      {
        status: 'pending',
        changedAt: new Date(reqMs).toISOString(),
        changedBy: input.requestedBy,
        note: `Exception requested: ${input.reason}`,
      },
      {
        status: 'approved',
        changedAt: new Date(aprMs).toISOString(),
        changedBy: input.approvedBy,
        note: `Approved until ${new Date(expMs).toISOString()} (underlying policy unchanged).`,
      },
    ],
  };

  return { record, findings };
}

/**
 * Transitions approved exceptions past `expiresAt` to `expired` immutably
 * and produces governance findings for expired and repeated extensions.
 */
export function evaluateExceptionsAsOf(
  exceptions: readonly ScheduleExceptionRecord[],
  policy: ExercisePolicy,
  asOfIso: string,
): {
  exceptions: ScheduleExceptionRecord[];
  expiredExceptionIds: string[];
  findings: GovernanceFinding[];
} {
  const asOfMs = parseTimestampMs(asOfIso);
  const updated: ScheduleExceptionRecord[] = [];
  const expiredExceptionIds: string[] = [];
  const findings: GovernanceFinding[] = [];
  const countByExercise = new Map<string, number>();

  for (const ex of exceptions) {
    if (ex.status === 'approved' || ex.status === 'expired') {
      countByExercise.set(ex.exerciseId, (countByExercise.get(ex.exerciseId) ?? 0) + 1);
    }

    if (ex.status === 'approved' && parseTimestampMs(ex.expiresAt) < asOfMs) {
      expiredExceptionIds.push(ex.exceptionId);
      updated.push({
        ...ex,
        status: 'expired',
        history: [
          ...ex.history,
          {
            status: 'expired',
            changedAt: asOfIso,
            changedBy: 'governance-evaluator',
            note: `Exception expired on ${ex.expiresAt}; original due date ${ex.originalDueAt} restored.`,
          },
        ],
      });
      findings.push({
        findingId: `exc-exp-${ex.exceptionId}`,
        code: 'schedule_exception_expired',
        category: 'exception',
        severity: 'high',
        exerciseId: ex.exerciseId,
        scheduleId: ex.scheduleId,
        message: `Schedule exception "${ex.exceptionId}" for "${ex.scheduleId}" expired on ${ex.expiresAt}.`,
        recommendedAction: 'Execute the overdue exercise immediately or submit a new reviewed exception.',
      });
    } else {
      updated.push(ex);
    }
  }

  for (const [exerciseId, count] of countByExercise.entries()) {
    if (count > policy.maxScheduleExtensions) {
      findings.push({
        findingId: `exc-rpt-${exerciseId}`,
        code: 'repeated_schedule_extension',
        category: 'exception',
        severity: 'high',
        exerciseId,
        message: `Exercise "${exerciseId}" accumulated ${count} exception(s), above limit ${policy.maxScheduleExtensions}.`,
        recommendedAction: 'Require governance committee review before approving further deferrals.',
      });
    }
  }

  return {
    exceptions: updated.sort((a, b) => a.exceptionId.localeCompare(b.exceptionId)),
    expiredExceptionIds: expiredExceptionIds.sort(),
    findings,
  };
}

/**
 * Resolves the effective due date using only currently active (unexpired)
 * approved exceptions. Expired exceptions never extend due dates.
 */
export function resolveEffectiveDueDate(
  schedule: ScheduledExercise,
  exceptions: readonly ScheduleExceptionRecord[],
  asOfIso: string,
): {
  originalDueAt: string;
  effectiveDueAt: string;
  activeExceptionId: string | null;
  policyModified: false;
} {
  const asOfMs = parseTimestampMs(asOfIso);
  const active = exceptions
    .filter(
      (ex) =>
        ex.scheduleId === schedule.scheduleId &&
        ex.status === 'approved' &&
        parseTimestampMs(ex.expiresAt) >= asOfMs,
    )
    .sort((a, b) => parseTimestampMs(b.extendedDueAt) - parseTimestampMs(a.extendedDueAt));

  if (active.length === 0) {
    return {
      originalDueAt: schedule.dueAt,
      effectiveDueAt: schedule.dueAt,
      activeExceptionId: null,
      policyModified: false,
    };
  }

  return {
    originalDueAt: schedule.dueAt,
    effectiveDueAt: active[0].extendedDueAt,
    activeExceptionId: active[0].exceptionId,
    policyModified: false,
  };
}

/**
 * Classifies every scheduled exercise as verified, executed-unverified,
 * deferred by active exception, overdue, approaching due, or upcoming.
 * Never assumes a scheduled exercise was completed.
 */
export function evaluateScheduleTimeliness(
  schedules: readonly ScheduledExercise[],
  verifications: readonly CompletionVerificationResult[],
  exceptions: readonly ScheduleExceptionRecord[],
  policy: ExercisePolicy,
  asOfIso: string,
): {
  timeliness: ScheduleTimelinessRecord[];
  overdue: ScheduleTimelinessRecord[];
  findings: GovernanceFinding[];
} {
  const asOfMs = parseTimestampMs(asOfIso);
  const verBySchedule = new Map<string, CompletionVerificationResult>();
  for (const v of verifications) {
    const existing = verBySchedule.get(v.scheduleId);
    if (!existing || parseTimestampMs(v.verifiedAt) >= parseTimestampMs(existing.verifiedAt)) {
      verBySchedule.set(v.scheduleId, v);
    }
  }

  const timeliness: ScheduleTimelinessRecord[] = [];
  const overdue: ScheduleTimelinessRecord[] = [];
  const findings: GovernanceFinding[] = [];

  for (const schedule of [...schedules].sort(
    (a, b) =>
      parseTimestampMs(a.dueAt) - parseTimestampMs(b.dueAt) ||
      a.scheduleId.localeCompare(b.scheduleId),
  )) {
    const resolved = resolveEffectiveDueDate(schedule, exceptions, asOfIso);
    const effDueMs = parseTimestampMs(resolved.effectiveDueAt);
    const origDueMs = parseTimestampMs(schedule.dueAt);
    const daysUntilDue = Math.round(((effDueMs - asOfMs) / (86400 * 1000)) * 100) / 100;
    const verification = verBySchedule.get(schedule.scheduleId);

    let state: ScheduleTimelinessRecord['state'];
    if (schedule.status === 'cancelled') {
      state = 'cancelled';
    } else if (verification?.verifiedCompliant) {
      state = 'completed_verified';
    } else if (verification?.executed) {
      state = 'executed_unverified';
      findings.push({
        findingId: `time-unver-${schedule.scheduleId}`,
        code: 'exercise_executed_not_verified',
        category: 'completion',
        severity: 'high',
        exerciseId: schedule.exerciseId,
        scheduleId: schedule.scheduleId,
        message: `Exercise "${schedule.scheduleId}" executed (${verification.status}) but is not verified compliant.`,
        recommendedAction: 'Resolve missing completion evidence or rerun failed recovery drill.',
      });
    } else if (asOfMs > effDueMs) {
      state = 'overdue';
      findings.push({
        findingId: `time-overdue-${schedule.scheduleId}`,
        code: 'exercise_overdue',
        category: 'overdue',
        severity: 'critical',
        exerciseId: schedule.exerciseId,
        scheduleId: schedule.scheduleId,
        message: `Exercise "${schedule.scheduleId}" (${schedule.exerciseId}) is overdue (effective due ${resolved.effectiveDueAt}).`,
        recommendedAction: 'Schedule and complete the overdue recovery exercise immediately.',
      });
    } else if (resolved.activeExceptionId && asOfMs > origDueMs) {
      state = 'deferred_by_exception';
    } else if (daysUntilDue <= policy.approachingDueDays) {
      state = 'approaching_due';
      findings.push({
        findingId: `time-soon-${schedule.scheduleId}`,
        code: 'exercise_approaching_due',
        category: 'schedule',
        severity: 'low',
        exerciseId: schedule.exerciseId,
        scheduleId: schedule.scheduleId,
        message: `Exercise "${schedule.scheduleId}" is due in ${daysUntilDue} day(s) (${resolved.effectiveDueAt}).`,
        recommendedAction: 'Confirm owner availability and finalize mandatory pre-execution approvals.',
      });
    } else {
      state = 'upcoming';
    }

    const record: ScheduleTimelinessRecord = {
      scheduleId: schedule.scheduleId,
      exerciseId: schedule.exerciseId,
      originalDueAt: resolved.originalDueAt,
      effectiveDueAt: resolved.effectiveDueAt,
      state,
      daysUntilDue,
      activeExceptionId: resolved.activeExceptionId,
    };
    timeliness.push(record);
    if (state === 'overdue') {
      overdue.push(record);
    }
  }

  return { timeliness, overdue, findings };
}