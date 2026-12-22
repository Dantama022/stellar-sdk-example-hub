import { Reviewer, ReviewerWorkload, ReviewTask, EligibilityResult, WorkloadConfig } from './types';

/** A task needs specialized review when it or its category demands qualifications or roles. */
export function requiresSpecializedReview(task: ReviewTask, config: WorkloadConfig): boolean {
  const req = config.categoryRequirements[task.category];
  return (
    task.requiredQualifications.length > 0 || !!req?.qualifications?.length || !!req?.roles?.length
  );
}

export function requiredQualifications(task: ReviewTask, config: WorkloadConfig): string[] {
  const fromCategory = config.categoryRequirements[task.category]?.qualifications ?? [];
  return [...new Set([...task.requiredQualifications, ...fromCategory])].sort();
}

export function evaluateEligibility(
  reviewer: Reviewer,
  task: ReviewTask,
  workload: ReviewerWorkload,
  effort: number,
  config: WorkloadConfig,
): EligibilityResult {
  const reasons: string[] = [];
  let eligible = true;
  const fail = (r: string) => {
    eligible = false;
    reasons.push(r);
  };

  if (reviewer.availability === 'unavailable' || reviewer.availability === 'departed') {
    fail(`reviewer is ${reviewer.availability}`);
  }
  if (!reviewer.categories.includes(task.category)) {
    fail(`does not cover category "${task.category}"`);
  }
  const missing = requiredQualifications(task, config).filter(
    (q) => !reviewer.qualifications.includes(q),
  );
  if (missing.length) fail(`missing qualifications: ${missing.join(', ')}`);
  const roles = config.categoryRequirements[task.category]?.roles;
  if (roles?.length && !roles.includes(reviewer.role)) {
    fail(`role "${reviewer.role}" not permitted for "${task.category}" (needs ${roles.join('/')})`);
  }
  if (workload.activeTasks >= reviewer.maxActiveTasks) {
    fail(`at task limit (${workload.activeTasks}/${reviewer.maxActiveTasks})`);
  }
  if (workload.remainingCapacity < effort) {
    fail(`insufficient capacity (${workload.remainingCapacity} remaining < ${effort} needed)`);
  }
  if (eligible) {
    reasons.push(
      `covers "${task.category}", qualified, ${workload.remainingCapacity} capacity remaining`,
    );
    if (reviewer.availability === 'limited') reasons.push('availability is limited');
  }
  return { reviewerId: reviewer.reviewerId, eligible, reasons };
}
