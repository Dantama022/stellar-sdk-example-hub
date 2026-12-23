/**
 * Tracks mandatory exercise approvals, enforces separation of duties between
 * exercise owners and approvers, preserves full decision history, and blocks
 * execution when required approvals are missing (ISSUE-550).
 */
import { parseTimestampMs } from './dr-readiness-types';
import {
  ApprovalDecision,
  ApprovalEvaluationResult,
  ApprovalRecord,
  ExerciseDefinition,
  ExercisePolicy,
  GovernanceFinding,
} from './exercise-governance-types';

export class ApprovalRequiredError extends Error {
  public readonly evaluation: ApprovalEvaluationResult;

  constructor(message: string, evaluation: ApprovalEvaluationResult) {
    super(message);
    this.name = 'ApprovalRequiredError';
    this.evaluation = evaluation;
  }
}

export interface RecordApprovalInput {
  approvalId: string;
  scheduleId: string;
  exerciseId: string;
  approverId: string;
  approverName: string;
  role: string;
  decision: ApprovalDecision;
  decidedAt: string;
  rationale: string;
  ticketRef?: string;
}

/** Appends a validated, immutable approval decision to the approval ledger. */
export function recordApprovalDecision(
  existing: readonly ApprovalRecord[],
  input: RecordApprovalInput,
): ApprovalRecord[] {
  if (!input.approverId?.trim() || !input.role?.trim()) {
    throw new Error('Approval decision requires non-empty approverId and role.');
  }
  if (!input.rationale?.trim()) {
    throw new Error('Approval decision requires a rationale.');
  }
  parseTimestampMs(input.decidedAt);

  const entry: ApprovalRecord = {
    approvalId: input.approvalId,
    scheduleId: input.scheduleId,
    exerciseId: input.exerciseId,
    approverId: input.approverId,
    approverName: input.approverName,
    role: input.role,
    decision: input.decision,
    decidedAt: new Date(parseTimestampMs(input.decidedAt)).toISOString(),
    rationale: input.rationale,
    ticketRef: input.ticketRef,
  };

  return [...existing, entry];
}

/**
 * Evaluates all approval decisions recorded for a scheduled exercise against
 * policy roles, minimum approval count, and owner-approver separation rules.
 */
export function evaluateExerciseApprovals(
  exercise: ExerciseDefinition,
  policy: ExercisePolicy,
  allApprovals: readonly ApprovalRecord[],
  scheduleId: string,
): ApprovalEvaluationResult {
  const history = allApprovals
    .filter((a) => a.scheduleId === scheduleId && a.exerciseId === exercise.exerciseId)
    .sort((a, b) => parseTimestampMs(a.decidedAt) - parseTimestampMs(b.decidedAt));

  // Track latest decision per (approverId, role) while preserving full history.
  const latestByActorRole = new Map<string, ApprovalRecord>();
  for (const record of history) {
    latestByActorRole.set(`${record.approverId}::${record.role}`, record);
  }

  const eligibleApprovals: ApprovalRecord[] = [];
  const rejectedApprovals: ApprovalRecord[] = [];
  const selfApprovalViolations: ApprovalRecord[] = [];
  const findings: GovernanceFinding[] = [];

  for (const record of latestByActorRole.values()) {
    if (record.decision === 'rejected') {
      rejectedApprovals.push(record);
      continue;
    }
    if (
      policy.requireDistinctOwnerAndApprover &&
      exercise.owner &&
      record.approverId === exercise.owner.ownerId
    ) {
      selfApprovalViolations.push(record);
      findings.push({
        findingId: `apr-self-${scheduleId}-${record.approvalId}`,
        code: 'self_approval_forbidden',
        category: 'approval',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId,
        message: `Owner "${record.approverId}" attempted to approve their own exercise "${exercise.exerciseId}".`,
        recommendedAction: 'Obtain approval from an independent actor holding the required role.',
      });
      continue;
    }
    eligibleApprovals.push(record);
  }

  const approvedRoles = new Set(eligibleApprovals.map((a) => a.role));
  const missingRequiredRoles = exercise.requiredApproverRoles.filter(
    (role) => !approvedRoles.has(role),
  );

  for (const rej of rejectedApprovals) {
    findings.push({
      findingId: `apr-rej-${scheduleId}-${rej.approvalId}`,
      code: 'exercise_approval_rejected',
      category: 'approval',
      severity: 'critical',
      exerciseId: exercise.exerciseId,
      scheduleId,
      message: `Approval rejected by "${rej.approverId}" (${rej.role}): ${rej.rationale}`,
      recommendedAction: 'Resolve the rejection rationale and submit a fresh approval decision.',
    });
  }

  let status: ApprovalEvaluationResult['status'];
  if (!exercise.owner) {
    status = 'blocked';
    findings.push({
      findingId: `apr-noowner-${scheduleId}`,
      code: 'execution_blocked_unassigned',
      category: 'ownership',
      severity: 'critical',
      exerciseId: exercise.exerciseId,
      scheduleId,
      message: `Scheduled exercise "${scheduleId}" cannot execute because no owner is assigned.`,
      recommendedAction: 'Assign a responsible owner prior to seeking final execution approval.',
    });
  } else if (rejectedApprovals.length > 0) {
    status = 'rejected';
  } else if (
    missingRequiredRoles.length === 0 &&
    eligibleApprovals.length >= policy.minApprovals
  ) {
    status = 'approved';
  } else {
    status = 'pending';
    if (missingRequiredRoles.length > 0) {
      findings.push({
        findingId: `apr-missing-${scheduleId}`,
        code: 'missing_mandatory_approval',
        category: 'approval',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId,
        message: `Missing required approval role(s) for "${scheduleId}": ${missingRequiredRoles.join(', ')}.`,
        recommendedAction: 'Collect approval decisions from all missing required roles.',
      });
    } else if (eligibleApprovals.length < policy.minApprovals) {
      findings.push({
        findingId: `apr-count-${scheduleId}`,
        code: 'insufficient_approval_count',
        category: 'approval',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId,
        message: `Only ${eligibleApprovals.length} of ${policy.minApprovals} required approvals recorded for "${scheduleId}".`,
        recommendedAction: 'Collect additional independent approvals to meet policy minimum.',
      });
    }
  }

  return {
    scheduleId,
    exerciseId: exercise.exerciseId,
    status,
    canExecute: status === 'approved',
    approvedCount: eligibleApprovals.length,
    requiredMinApprovals: policy.minApprovals,
    missingRequiredRoles,
    eligibleApprovals,
    rejectedApprovals,
    selfApprovalViolations,
    findings,
    history,
  };
}

/** Rejects exercise execution immediately when mandatory approvals are absent or rejected. */
export function assertExerciseApprovedForExecution(
  exercise: ExerciseDefinition,
  policy: ExercisePolicy,
  allApprovals: readonly ApprovalRecord[],
  scheduleId: string,
): ApprovalEvaluationResult {
  const evaluation = evaluateExerciseApprovals(exercise, policy, allApprovals, scheduleId);
  if (!evaluation.canExecute) {
    throw new ApprovalRequiredError(
      `Execution rejected for "${scheduleId}" (${exercise.exerciseId}): approval status is "${evaluation.status}".`,
      evaluation,
    );
  }
  return evaluation;
}