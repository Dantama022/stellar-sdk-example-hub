/**
 * Builds deterministic JSON and readable terminal compliance governance reports
 * summarizing policies, schedules, approvals, ownership, completion evidence,
 * exceptions, overdue exercises, and follow-up actions (ISSUE-550).
 */
import { evaluateExerciseApprovals } from './exercise-approval';
import { validateExerciseCompletion } from './exercise-completion-validator';
import {
  evaluateExceptionsAsOf,
  evaluateScheduleTimeliness,
} from './exercise-exception-manager';
import {
  ApprovalRecord,
  CompletionVerificationResult,
  EXERCISE_GOVERNANCE_DISCLAIMER,
  ExerciseCompletionRecord,
  ExerciseDefinition,
  ExercisePolicy,
  GOVERNANCE_SEVERITY_RANK,
  GovernanceComplianceReport,
  GovernanceFinding,
  ScheduleExceptionRecord,
  ScheduledExercise,
  formatIsoInTimeZone,
} from './exercise-governance-types';
import {
  findUnassignedExercises,
  validateOwnershipAssignments,
} from './exercise-ownership';
import { validateExercisePolicy } from './exercise-policy';
import { detectScheduleConflicts } from './exercise-scheduler';

export interface BuildGovernanceReportInput {
  reportId: string;
  generatedAt: string;
  policies: readonly ExercisePolicy[];
  exercises: readonly ExerciseDefinition[];
  schedules: readonly ScheduledExercise[];
  approvals: readonly ApprovalRecord[];
  completions: readonly ExerciseCompletionRecord[];
  exceptions: readonly ScheduleExceptionRecord[];
  displayTimeZone?: string;
}

export function buildGovernanceComplianceReport(
  input: BuildGovernanceReportInput,
): GovernanceComplianceReport {
  const policyMap = new Map(input.policies.map((p) => [p.policyId, p]));
  const exerciseMap = new Map(input.exercises.map((e) => [e.exerciseId, e]));
  const displayTimeZone = input.displayTimeZone ?? input.policies[0]?.timezone ?? 'UTC';
  const findings: GovernanceFinding[] = [];

  // 1. Validate policies.
  for (const policy of [...input.policies].sort((a, b) =>
    a.policyId.localeCompare(b.policyId),
  )) {
    const validation = validateExercisePolicy(policy);
    for (const err of validation.errors) {
      findings.push({
        findingId: `pol-err-${policy.policyId}-${err.code}`,
        code: err.code,
        category: 'policy',
        severity: 'critical',
        message: `Policy "${policy.policyId}" invalid (${err.field}): ${err.message}`,
        recommendedAction: `Correct field "${err.field}" in policy "${policy.policyId}".`,
      });
    }
  }

  // 2. Ownership validation.
  const unassignedExerciseIds = findUnassignedExercises(input.exercises).map((e) => e.exerciseId);
  findings.push(...validateOwnershipAssignments(input.exercises));

  // 3. Schedule conflicts.
  const scheduleConflicts = detectScheduleConflicts(input.schedules, input.exercises);
  for (const conflict of scheduleConflicts) {
    findings.push({
      findingId: `sch-${conflict.conflictId}`,
      code: conflict.type,
      category: 'schedule',
      severity: conflict.severity,
      message: conflict.detail,
      recommendedAction: 'Adjust one of the conflicting schedule windows with documented rationale.',
    });
  }

  // 4. Approval evaluations per schedule.
  const approvalEvaluations = [];
  const approvalBySchedule = new Map<string, ReturnType<typeof evaluateExerciseApprovals>>();
  for (const schedule of [...input.schedules].sort((a, b) =>
    a.scheduleId.localeCompare(b.scheduleId),
  )) {
    const exercise = exerciseMap.get(schedule.exerciseId);
    const policy = exercise ? policyMap.get(exercise.policyId) : undefined;
    if (!exercise || !policy) {
      continue;
    }
    const evaluation = evaluateExerciseApprovals(
      exercise,
      policy,
      input.approvals,
      schedule.scheduleId,
    );
    approvalEvaluations.push(evaluation);
    approvalBySchedule.set(schedule.scheduleId, evaluation);
    findings.push(...evaluation.findings);
  }

  // 5. Completion verifications.
  const completionVerifications: CompletionVerificationResult[] = [];
  for (const completion of [...input.completions].sort((a, b) =>
    a.completionId.localeCompare(b.completionId),
  )) {
    const exercise = exerciseMap.get(completion.exerciseId);
    const policy = exercise ? policyMap.get(exercise.policyId) : undefined;
    if (!exercise || !policy) {
      continue;
    }
    const result = validateExerciseCompletion(exercise, policy, completion, {
      verifiedAt: input.generatedAt,
      approvalEvaluation: approvalBySchedule.get(completion.scheduleId),
    });
    completionVerifications.push(result);
    findings.push(...result.findings);
  }

  // 6. Exception expiry and repeated extensions.
  const primaryPolicy = input.policies[0];
  const exceptionEval = primaryPolicy
    ? evaluateExceptionsAsOf(input.exceptions, primaryPolicy, input.generatedAt)
    : {
        exceptions: [...input.exceptions],
        expiredExceptionIds: [],
        findings: [],
      };
  findings.push(...exceptionEval.findings);

  // 7. Timeliness / overdue detection.
  const timelinessEval = primaryPolicy
    ? evaluateScheduleTimeliness(
        input.schedules,
        completionVerifications,
        exceptionEval.exceptions,
        primaryPolicy,
        input.generatedAt,
      )
    : { timeliness: [], overdue: [], findings: [] };
  findings.push(...timelinessEval.findings);

  const upcomingExercises = timelinessEval.timeliness.filter(
    (t) =>
      t.state === 'upcoming' ||
      t.state === 'approaching_due' ||
      t.state === 'deferred_by_exception',
  );
  const completedVerifiedScheduleIds = timelinessEval.timeliness
    .filter((t) => t.state === 'completed_verified')
    .map((t) => t.scheduleId);
  const executedUnverifiedScheduleIds = timelinessEval.timeliness
    .filter((t) => t.state === 'executed_unverified')
    .map((t) => t.scheduleId);

  findings.sort(
    (a, b) =>
      GOVERNANCE_SEVERITY_RANK[a.severity] - GOVERNANCE_SEVERITY_RANK[b.severity] ||
      a.code.localeCompare(b.code) ||
      a.findingId.localeCompare(b.findingId),
  );

  const actionSet = new Set<string>();
  for (const f of findings) {
    if (f.severity !== 'low') {
      actionSet.add(f.recommendedAction);
    }
  }

  const limitations = [
    'Schedule and approval records are evaluated purely in memory from local fixtures.',
    'Exceptions are tracked separately and never alter underlying policy configurations.',
  ];

  return {
    reportId: input.reportId,
    generatedAt: input.generatedAt,
    timezone: displayTimeZone,
    policies: [...input.policies].sort((a, b) => a.policyId.localeCompare(b.policyId)),
    upcomingExercises,
    overdueExercises: timelinessEval.overdue,
    completedVerifiedScheduleIds,
    executedUnverifiedScheduleIds,
    scheduleConflicts,
    approvalEvaluations,
    ownershipSummary: {
      totalExercises: input.exercises.length,
      assignedCount: input.exercises.length - unassignedExerciseIds.length,
      unassignedExerciseIds,
    },
    completionVerifications,
    exceptions: exceptionEval.exceptions,
    expiredExceptionIds: exceptionEval.expiredExceptionIds,
    findings,
    requiredFollowUpActions: [...actionSet],
    limitations,
    disclaimer: EXERCISE_GOVERNANCE_DISCLAIMER,
  };
}

export function formatGovernanceReportJson(report: GovernanceComplianceReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatGovernanceReportText(report: GovernanceComplianceReport): string {
  const lines: string[] = [
    `DR Exercise Governance Report: ${report.reportId}`,
    `Generated At: ${report.generatedAt} (${formatIsoInTimeZone(report.generatedAt, report.timezone)})`,
    `Active Policies: ${report.policies.map((p) => `${p.policyId}@${p.policyVersion} (${p.frequency})`).join(', ')}`,
    `Ownership: ${report.ownershipSummary.assignedCount}/${report.ownershipSummary.totalExercises} assigned` +
      (report.ownershipSummary.unassignedExerciseIds.length > 0
        ? ` [unassigned: ${report.ownershipSummary.unassignedExerciseIds.join(', ')}]`
        : ''),
    `Schedules: upcoming/deferred=${report.upcomingExercises.length}, overdue=${report.overdueExercises.length}, verified=${report.completedVerifiedScheduleIds.length}, executed_unverified=${report.executedUnverifiedScheduleIds.length}`,
    `Conflicts: ${report.scheduleConflicts.length} | Exceptions: ${report.exceptions.length} (expired=${report.expiredExceptionIds.length})`,
  ];

  if (report.overdueExercises.length > 0) {
    lines.push('Overdue Exercises:');
    for (const o of report.overdueExercises) {
      lines.push(
        `  - ${o.scheduleId} (${o.exerciseId}): effective due ${o.effectiveDueAt} (${o.daysUntilDue}d)`,
      );
    }
  }

  if (report.completionVerifications.length > 0) {
    lines.push('Completion Verifications:');
    for (const cv of report.completionVerifications) {
      lines.push(
        `  - ${cv.scheduleId}: ${cv.status} (executed=${cv.executed}, verifiedCompliant=${cv.verifiedCompliant}, rpo=${cv.rpoCompliant}, rto=${cv.rtoCompliant})`,
      );
    }
  }

  if (report.findings.length > 0) {
    lines.push(`Governance Findings (${report.findings.length}):`);
    for (const f of report.findings) {
      lines.push(`  - [${f.severity}] ${f.code}: ${f.message}`);
    }
  }

  if (report.requiredFollowUpActions.length > 0) {
    lines.push('Required Follow-Up Actions:');
    for (const action of report.requiredFollowUpActions) {
      lines.push(`  - ${action}`);
    }
  }

  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}