import { Reviewer, ReviewerWorkload, ReviewTask, StrategyName, WorkloadConfig } from './types';

export interface Candidate {
  reviewer: Reviewer;
  workload: ReviewerWorkload;
}

const PRIORITY_RANK: Record<ReviewTask['priority'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Deterministic processing order for batch planning. */
export function orderTasks(tasks: ReviewTask[], strategy: StrategyName): ReviewTask[] {
  const byDeadline = (a: ReviewTask, b: ReviewTask) =>
    Date.parse(a.deadline) - Date.parse(b.deadline);
  const byPriority = (a: ReviewTask, b: ReviewTask) =>
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  const byId = (a: ReviewTask, b: ReviewTask) => a.taskId.localeCompare(b.taskId);
  return [...tasks].sort((a, b) =>
    strategy === 'deadline_aware'
      ? byDeadline(a, b) || byPriority(a, b) || byId(a, b)
      : byPriority(a, b) || byDeadline(a, b) || byId(a, b),
  );
}

function weightedScore(w: ReviewerWorkload, config: WorkloadConfig): number {
  const hpShare = w.totalEffort > 0 ? w.highPriorityEffort / w.totalEffort : 0;
  const s = config.strategyWeights;
  return (
    s.utilization * (w.utilizationPct / 100) +
    s.highPriority * hpShare +
    s.deadlinePressure * w.upcomingDeadlines
  );
}

/**
 * Picks one reviewer from already-eligible candidates. Returns a score per candidate (lower wins)
 * and breaks ties by reviewerId so results are reproducible.
 */
export function selectReviewer(
  strategy: StrategyName,
  task: ReviewTask,
  candidates: Candidate[],
  effort: number,
  config: WorkloadConfig,
): { reviewerId: string; explanation: string } | null {
  if (!candidates.length) return null;
  const high = task.priority === 'high' || task.priority === 'critical';
  const score = ({ reviewer, workload: w }: Candidate): number[] => {
    switch (strategy) {
      case 'least_loaded':
        return [w.utilizationPct];
      case 'weighted':
        return [weightedScore(w, config)];
      case 'priority_aware':
        return high ? [w.highPriorityEffort, w.utilizationPct] : [w.utilizationPct];
      case 'deadline_aware':
        return [w.overdueAssignments + w.upcomingDeadlines, w.utilizationPct];
      case 'category_based':
        return [reviewer.categories[0] === task.category ? 0 : 1, w.utilizationPct];
      case 'capacity_constrained':
        // Best fit: smallest leftover capacity, keeping large blocks free for large tasks.
        return [w.remainingCapacity - effort];
    }
  };
  const ranked = candidates
    .map((c) => ({ c, s: score(c) }))
    .sort((a, b) => {
      for (let i = 0; i < a.s.length; i++) if (a.s[i] !== b.s[i]) return a.s[i] - b.s[i];
      return a.c.reviewer.reviewerId.localeCompare(b.c.reviewer.reviewerId);
    });
  const best = ranked[0];
  const w = best.c.workload;
  const why: Record<StrategyName, string> = {
    least_loaded: `lowest utilization (${w.utilizationPct}%)`,
    weighted: `lowest weighted workload score (${round(best.s[0])})`,
    priority_aware: high
      ? `least high-priority effort (${w.highPriorityEffort}) for a ${task.priority} task`
      : `lowest utilization (${w.utilizationPct}%)`,
    deadline_aware: `fewest overdue/near-deadline tasks (${best.s[0]})`,
    category_based:
      best.s[0] === 0
        ? `primary category is "${task.category}"`
        : `no primary "${task.category}" reviewer; lowest utilization (${w.utilizationPct}%)`,
    capacity_constrained: `best capacity fit (${best.s[0]} points left after assignment)`,
  };
  return {
    reviewerId: best.c.reviewer.reviewerId,
    explanation: `${strategy}: ${best.c.reviewer.reviewerId} chosen from ${candidates.length} eligible, ${why[strategy]}`,
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
