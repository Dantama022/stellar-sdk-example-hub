import { Assignment, Reviewer, ReviewerWorkload, ReviewTask, WorkloadConfig } from './types';

export const CAPACITY_NOTICE =
  'Application-level reviewer management only. Assignments are not Stellar ledger state and no on-chain action is taken.';

export type AssignmentErrorCode =
  | 'invalid_input'
  | 'invalid_workload_estimate'
  | 'not_found'
  | 'no_eligible_reviewer'
  | 'ineligible_reviewer'
  | 'capacity_exceeded'
  | 'reviewer_unavailable'
  | 'duplicate_assignment'
  | 'concurrent_assignment'
  | 'stale_workload'
  | 'approval_required'
  | 'approval_failed'
  | 'active_review';

export class AssignmentError extends Error {
  constructor(
    public readonly code: AssignmentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AssignmentError';
  }
}

export const DEFAULT_WORKLOAD_CONFIG: WorkloadConfig = {
  complexityWeight: 0.25,
  priorityWeights: { low: 1, medium: 1, high: 1.5, critical: 2 },
  deadlinePressureWindowHours: 48,
  overloadThresholdPct: 100,
  strategyWeights: { utilization: 0.6, highPriority: 0.25, deadlinePressure: 0.15 },
  categoryRequirements: {},
  requireApproval: false,
  approvers: [],
  rejectStaleRecommendations: false,
};

export function validateTask(task: ReviewTask): void {
  if (!task.taskId?.trim()) throw new AssignmentError('invalid_input', 'Task requires taskId');
  if (!Number.isFinite(task.estimatedEffortPoints) || task.estimatedEffortPoints <= 0) {
    throw new AssignmentError(
      'invalid_workload_estimate',
      `Task "${task.taskId}" has invalid effort estimate ${task.estimatedEffortPoints}`,
    );
  }
  if (!Number.isInteger(task.complexity) || task.complexity < 1 || task.complexity > 5) {
    throw new AssignmentError(
      'invalid_workload_estimate',
      `Task "${task.taskId}" complexity must be an integer 1-5`,
    );
  }
  if (!Number.isFinite(Date.parse(task.deadline))) {
    throw new AssignmentError('invalid_input', `Task "${task.taskId}" has invalid deadline`);
  }
}

export function validateReviewer(reviewer: Reviewer): void {
  if (!reviewer.reviewerId?.trim()) {
    throw new AssignmentError('invalid_input', 'Reviewer requires reviewerId');
  }
  if (!Number.isFinite(reviewer.capacityPoints) || reviewer.capacityPoints < 0) {
    throw new AssignmentError(
      'invalid_input',
      `Reviewer "${reviewer.reviewerId}" has invalid capacity`,
    );
  }
  if (!Number.isInteger(reviewer.maxActiveTasks) || reviewer.maxActiveTasks < 0) {
    throw new AssignmentError(
      'invalid_input',
      `Reviewer "${reviewer.reviewerId}" has invalid maxActiveTasks`,
    );
  }
}

/** Effort weighted by complexity, so ten trivial tasks do not equal ten hard ones. */
export function taskEffort(task: ReviewTask, config: WorkloadConfig): number {
  validateTask(task);
  const factor = 1 + (task.complexity - 1) * config.complexityWeight;
  return round(task.estimatedEffortPoints * factor);
}

export const MAX_UTILIZATION_PCT = 999;

export function isOpen(a: Assignment): boolean {
  return a.status === 'active' || a.status === 'in_review';
}

export function calculateWorkload(
  reviewer: Reviewer,
  assignments: Assignment[],
  tasks: Map<string, ReviewTask>,
  now: string,
  config: WorkloadConfig,
): ReviewerWorkload {
  const nowMs = Date.parse(now);
  const windowMs = config.deadlinePressureWindowHours * 3600_000;
  const open = assignments.filter((a) => a.reviewerId === reviewer.reviewerId && isOpen(a));
  let totalEffort = 0;
  let highPriorityEffort = 0;
  let overdue = 0;
  let upcoming = 0;
  for (const a of open) {
    totalEffort += a.effortPoints;
    const task = tasks.get(a.taskId);
    if (!task) continue;
    if (task.priority === 'high' || task.priority === 'critical')
      highPriorityEffort += a.effortPoints;
    const due = Date.parse(task.deadline);
    if (due < nowMs) overdue++;
    else if (due - nowMs <= windowMs) upcoming++;
  }
  // Capped so zero-capacity reviewers serialize to JSON as a number, not null.
  const utilizationPct =
    reviewer.capacityPoints > 0
      ? Math.min(MAX_UTILIZATION_PCT, round((totalEffort / reviewer.capacityPoints) * 100))
      : totalEffort > 0
        ? MAX_UTILIZATION_PCT
        : 0;
  return {
    reviewerId: reviewer.reviewerId,
    activeTaskIds: open.map((a) => a.taskId).sort(),
    activeTasks: open.length,
    totalEffort: round(totalEffort),
    remainingCapacity: round(reviewer.capacityPoints - totalEffort),
    highPriorityEffort: round(highPriorityEffort),
    overdueAssignments: overdue,
    upcomingDeadlines: upcoming,
    utilizationPct,
    overCapacity: totalEffort > reviewer.capacityPoints,
  };
}

export function isOverloaded(w: ReviewerWorkload, config: WorkloadConfig): boolean {
  return w.overCapacity || w.utilizationPct > config.overloadThresholdPct;
}

export function round(n: number): number {
  return Math.round(n * 100) / 100;
}
