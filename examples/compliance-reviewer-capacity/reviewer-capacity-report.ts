import { CAPACITY_NOTICE, isOverloaded, round, taskEffort } from './reviewer-capacity';
import { requiresSpecializedReview } from './reviewer-eligibility';
import { ReviewAssignmentEngine } from './review-assignment';
import { CapacityReport, SpecializedBottleneck } from './types';

/** Identifiers, counts and effort only: no evidence contents are included. */
export function generateCapacityReport(
  engine: ReviewAssignmentEngine,
  now: string,
): CapacityReport {
  const cfg = engine.config;
  const workloads = engine.workloads();
  const assignments = engine.getAssignments();
  const done = new Set(assignments.filter((a) => a.status === 'completed').map((a) => a.taskId));
  const pending = engine.listTasks().filter((t) => !done.has(t.taskId));
  const unassignedTasks = engine.unassignedTasks();
  const unassignedIds = new Set(unassignedTasks.map((u) => u.taskId));

  const usable = engine
    .listReviewers()
    .filter((r) => r.availability === 'available' || r.availability === 'limited');
  const usableIds = new Set(usable.map((r) => r.reviewerId));
  const totalCapacity = round(usable.reduce((s, r) => s + r.capacityPoints, 0));
  const availableCapacity = round(
    workloads
      .filter((w) => usableIds.has(w.reviewerId))
      .reduce((s, w) => s + Math.max(0, w.remainingCapacity), 0),
  );
  const overloadedReviewers = workloads
    .filter((w) => isOverloaded(w, cfg))
    .map((w) => w.reviewerId);

  const byCategory = new Map<string, number>();
  for (const t of engine.listTasks()) {
    if (unassignedIds.has(t.taskId) && requiresSpecializedReview(t, cfg)) {
      byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + taskEffort(t, cfg));
    }
  }
  const specializedBottlenecks: SpecializedBottleneck[] = [];
  for (const [category, pendingEffort] of [...byCategory].sort(([a], [b]) => a.localeCompare(b))) {
    const sample = engine
      .listTasks()
      .find((t) => t.category === category && unassignedIds.has(t.taskId))!;
    const eligible = engine
      .eligibility(sample.taskId)
      .filter((e) => e.eligible)
      .map((e) => e.reviewerId);
    const eligibleRemainingCapacity = round(
      workloads
        .filter((w) => eligible.includes(w.reviewerId))
        .reduce((s, w) => s + w.remainingCapacity, 0),
    );
    if (eligibleRemainingCapacity < pendingEffort) {
      specializedBottlenecks.push({
        category,
        pendingEffort: round(pendingEffort),
        eligibleReviewers: eligible,
        eligibleRemainingCapacity,
      });
    }
  }

  const unassignedEffort = round(
    engine
      .listTasks()
      .filter((t) => unassignedIds.has(t.taskId))
      .reduce((s, t) => s + taskEffort(t, cfg), 0),
  );
  const shortfall = round(Math.max(0, unassignedEffort - availableCapacity));

  const recommendedAdjustments: string[] = [];
  for (const id of overloadedReviewers)
    recommendedAdjustments.push(`Rebalance work away from ${id} (run recoverCapacity)`);
  for (const b of specializedBottlenecks) {
    recommendedAdjustments.push(
      `Add qualified capacity for "${b.category}": ${b.pendingEffort} effort pending, ${b.eligibleRemainingCapacity} available`,
    );
  }
  if (shortfall > 0) recommendedAdjustments.push(`Overall shortfall of ${shortfall} effort points`);
  for (const w of workloads.filter((x) => x.overdueAssignments > 0)) {
    recommendedAdjustments.push(
      `${w.reviewerId} has ${w.overdueAssignments} overdue assignment(s)`,
    );
  }

  return {
    generatedAt: now,
    notice: CAPACITY_NOTICE,
    totalPendingTasks: pending.length,
    totalCapacity,
    availableCapacity,
    workloads,
    overloadedReviewers,
    unassignedTasks,
    specializedBottlenecks,
    predictedShortage: { unassignedEffort, availableCapacity, shortfall },
    recommendedAdjustments,
  };
}
