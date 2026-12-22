import { QaSamplingError } from './qa-sampling-model';
import { IndependenceRules, QaReviewer, QaTask, QaTaskEvent, SamplingRun } from './types';

export const DEFAULT_INDEPENDENCE_RULES: IndependenceRules = {
  requireIndependence: true,
  separateTeams: false,
  conflicts: {},
  originalTeams: {},
};

/** Returns null when the QA reviewer may audit the task, otherwise the conflict reason. */
export function independenceConflict(
  task: QaTask,
  reviewer: QaReviewer,
  rules: IndependenceRules,
): string | null {
  if (rules.requireIndependence && reviewer.reviewerId === task.originalReviewerId) {
    return 'cannot audit own original decision';
  }
  if ((rules.conflicts[reviewer.reviewerId] ?? []).includes(task.originalReviewerId)) {
    return `declared conflict with ${task.originalReviewerId}`;
  }
  const team = rules.originalTeams[task.originalReviewerId];
  if (rules.separateTeams && team && reviewer.team === team) {
    return `same team (${team}) as ${task.originalReviewerId}`;
  }
  return null;
}

function push(task: QaTask, e: Omit<QaTaskEvent, 'sequence'>): void {
  task.events.push({ sequence: task.events.length, ...e });
}

/**
 * Assigns unassigned tasks to the least-loaded independent reviewer (ties by id).
 * Tasks with no independent reviewer stay unassigned and are returned with reasons.
 */
export function assignQaTasks(
  run: SamplingRun,
  reviewers: QaReviewer[],
  rules: IndependenceRules,
  actorId: string,
  at: string,
): { assigned: string[]; unassigned: { taskId: string; reason: string }[] } {
  const load = new Map(reviewers.map((r) => [r.reviewerId, 0]));
  for (const t of run.tasks)
    if (t.qaReviewerId && t.status === 'assigned')
      load.set(t.qaReviewerId, (load.get(t.qaReviewerId) ?? 0) + 1);
  const assigned: string[] = [];
  const unassigned: { taskId: string; reason: string }[] = [];
  for (const task of run.tasks.filter((t) => t.status === 'unassigned')) {
    const eligible = reviewers
      .filter((r) => !independenceConflict(task, r, rules))
      .sort(
        (a, b) =>
          load.get(a.reviewerId)! - load.get(b.reviewerId)! ||
          a.reviewerId.localeCompare(b.reviewerId),
      );
    if (!eligible.length) {
      unassigned.push({
        taskId: task.taskId,
        reason: reviewers.length
          ? `no independent reviewer: ${reviewers.map((r) => `${r.reviewerId} (${independenceConflict(task, r, rules)})`).join(', ')}`
          : 'no QA reviewers supplied',
      });
      continue;
    }
    const pick = eligible[0];
    task.qaReviewerId = pick.reviewerId;
    task.status = 'assigned';
    load.set(pick.reviewerId, load.get(pick.reviewerId)! + 1);
    push(task, {
      at,
      actorId,
      action: 'assigned',
      qaReviewerId: pick.reviewerId,
      reason: `least-loaded independent reviewer`,
    });
    assigned.push(task.taskId);
  }
  return { assigned, unassigned };
}

export function reassignQaTask(
  run: SamplingRun,
  taskId: string,
  reviewer: QaReviewer,
  rules: IndependenceRules,
  reason: string,
  actorId: string,
  at: string,
): QaTask {
  const task = findTask(run, taskId);
  if (task.status === 'completed')
    throw new QaSamplingError('invalid_transition', `QA task "${taskId}" is completed`);
  const conflict = independenceConflict(task, reviewer, rules);
  if (conflict)
    throw new QaSamplingError(
      'insufficient_independent_reviewers',
      `${reviewer.reviewerId}: ${conflict}`,
    );
  const from = task.qaReviewerId;
  task.qaReviewerId = reviewer.reviewerId;
  task.status = 'assigned';
  push(task, {
    at,
    actorId,
    action: from ? 'reassigned' : 'assigned',
    qaReviewerId: reviewer.reviewerId,
    reason: from ? `from ${from}: ${reason}` : reason,
  });
  return task;
}

export function completeQaTask(
  run: SamplingRun,
  taskId: string,
  actorId: string,
  at: string,
): QaTask {
  const task = findTask(run, taskId);
  if (task.status !== 'assigned')
    throw new QaSamplingError('invalid_transition', `QA task "${taskId}" is ${task.status}`);
  task.status = 'completed';
  push(task, {
    at,
    actorId,
    action: 'completed',
    qaReviewerId: task.qaReviewerId,
    reason: 'QA review completed',
  });
  return task;
}

function findTask(run: SamplingRun, taskId: string): QaTask {
  const t = run.tasks.find((x) => x.taskId === taskId);
  if (!t) throw new QaSamplingError('not_found', `Unknown QA task "${taskId}"`);
  return t;
}
