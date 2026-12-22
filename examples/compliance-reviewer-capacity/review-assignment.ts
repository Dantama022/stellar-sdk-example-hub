import {
  AssignmentError,
  DEFAULT_WORKLOAD_CONFIG,
  calculateWorkload,
  isOpen,
  isOverloaded,
  taskEffort,
  validateReviewer,
  validateTask,
} from './reviewer-capacity';
import { evaluateEligibility } from './reviewer-eligibility';
import { Candidate, orderTasks, selectReviewer } from './review-workload-balancing';
import {
  Assignment,
  AssignmentEvent,
  AssignmentPlan,
  AssignmentRecommendation,
  CapacityRecoveryResult,
  EligibilityResult,
  Reviewer,
  ReviewerWorkload,
  ReviewTask,
  StrategyName,
  UnassignableTask,
  WorkloadConfig,
} from './types';

export interface CommitOptions {
  actorId: string;
  approverId?: string;
  reason?: string;
}

export interface ReassignOptions {
  actorId: string;
  reason: string;
  strategy?: StrategyName;
  toReviewerId?: string;
  /** Required to move a task whose review has already started. */
  confirmActiveReview?: boolean;
}

/**
 * In-memory assignment engine. Recommendations (`recommend`, `plan`) never mutate state;
 * only `commit`, `reassign`, `startReview`, `complete` and `recoverCapacity` do. Every
 * mutation bumps `version`, which is how stale and concurrent commits are detected.
 */
export class ReviewAssignmentEngine {
  readonly config: WorkloadConfig;
  private readonly reviewers = new Map<string, Reviewer>();
  private readonly tasks = new Map<string, ReviewTask>();
  private readonly assignments: Assignment[] = [];
  private readonly history = new Map<string, AssignmentEvent[]>();
  private version = 0;
  private nextId = 1;

  constructor(
    config: Partial<WorkloadConfig> = {},
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {
    this.config = { ...DEFAULT_WORKLOAD_CONFIG, ...config };
  }

  getVersion(): number {
    return this.version;
  }

  addReviewer(reviewer: Reviewer): void {
    validateReviewer(reviewer);
    if (this.reviewers.has(reviewer.reviewerId)) {
      throw new AssignmentError('invalid_input', `Duplicate reviewer "${reviewer.reviewerId}"`);
    }
    this.reviewers.set(reviewer.reviewerId, { ...reviewer });
    this.version++;
  }

  /** Changes availability or capacity; callers then run `recoverCapacity` to rebalance. */
  updateReviewer(reviewerId: string, patch: Partial<Omit<Reviewer, 'reviewerId'>>): void {
    const updated = { ...this.getReviewer(reviewerId), ...patch };
    validateReviewer(updated);
    this.reviewers.set(reviewerId, updated);
    this.version++;
  }

  addTask(task: ReviewTask): void {
    validateTask(task);
    if (this.tasks.has(task.taskId)) {
      throw new AssignmentError('duplicate_assignment', `Duplicate task "${task.taskId}"`);
    }
    this.tasks.set(task.taskId, { ...task });
    this.version++;
  }

  getReviewer(reviewerId: string): Reviewer {
    const r = this.reviewers.get(reviewerId);
    if (!r) throw new AssignmentError('not_found', `Unknown reviewer "${reviewerId}"`);
    return r;
  }

  getTask(taskId: string): ReviewTask {
    const t = this.tasks.get(taskId);
    if (!t) throw new AssignmentError('not_found', `Unknown task "${taskId}"`);
    return t;
  }

  listReviewers(): Reviewer[] {
    return [...this.reviewers.values()].sort((a, b) => a.reviewerId.localeCompare(b.reviewerId));
  }

  listTasks(): ReviewTask[] {
    return [...this.tasks.values()].sort((a, b) => a.taskId.localeCompare(b.taskId));
  }

  getAssignments(): Assignment[] {
    return this.assignments.map((a) => ({ ...a }));
  }

  getHistory(taskId: string): AssignmentEvent[] {
    return (this.history.get(taskId) ?? []).map((e) => ({ ...e }));
  }

  openAssignment(taskId: string): Assignment | undefined {
    return this.assignments.find((a) => a.taskId === taskId && isOpen(a));
  }

  workload(reviewerId: string, extra: Assignment[] = []): ReviewerWorkload {
    return calculateWorkload(
      this.getReviewer(reviewerId),
      [...this.assignments, ...extra],
      this.tasks,
      this.clock(),
      this.config,
    );
  }

  workloads(): ReviewerWorkload[] {
    return this.listReviewers().map((r) => this.workload(r.reviewerId));
  }

  eligibility(
    taskId: string,
    extra: Assignment[] = [],
    exclude: string[] = [],
  ): EligibilityResult[] {
    const task = this.getTask(taskId);
    const effort = taskEffort(task, this.config);
    return this.listReviewers()
      .filter((r) => !exclude.includes(r.reviewerId))
      .map((r) =>
        evaluateEligibility(r, task, this.workload(r.reviewerId, extra), effort, this.config),
      );
  }

  recommend(
    taskId: string,
    strategy: StrategyName,
    extra: Assignment[] = [],
    exclude: string[] = [],
  ): AssignmentRecommendation {
    const task = this.getTask(taskId);
    const effort = taskEffort(task, this.config);
    const candidates = this.eligibility(taskId, extra, exclude);
    const eligible: Candidate[] = candidates
      .filter((c) => c.eligible)
      .map((c) => ({
        reviewer: this.getReviewer(c.reviewerId),
        workload: this.workload(c.reviewerId, extra),
      }));
    const pick = selectReviewer(strategy, task, eligible, effort, this.config);
    return {
      taskId,
      reviewerId: pick?.reviewerId ?? null,
      strategy,
      effortPoints: effort,
      explanation: pick
        ? [pick.explanation]
        : [
            'no eligible reviewer',
            ...candidates.map((c) => `${c.reviewerId}: ${c.reasons.join('; ')}`),
          ],
      candidates,
      basedOnVersion: this.version,
    };
  }

  /** Plans every unassigned task without mutating state, simulating load as it goes. */
  plan(strategy: StrategyName): AssignmentPlan {
    const simulated: Assignment[] = [];
    const recommendations: AssignmentRecommendation[] = [];
    const unassignable: UnassignableTask[] = [];
    const pending = this.listTasks().filter(
      (t) =>
        !this.assignments.some(
          (a) => a.taskId === t.taskId && (isOpen(a) || a.status === 'completed'),
        ),
    );
    for (const task of orderTasks(pending, strategy)) {
      const rec = this.recommend(task.taskId, strategy, simulated);
      if (rec.reviewerId) {
        recommendations.push(rec);
        simulated.push(this.draft(task.taskId, rec.reviewerId, rec.effortPoints));
      } else {
        unassignable.push({ taskId: task.taskId, reasons: rec.explanation.slice(1) });
      }
    }
    return { strategy, recommendations, unassignable };
  }

  /** Commits a recommendation after re-checking approval, duplicates, staleness and eligibility. */
  commit(rec: AssignmentRecommendation, opts: CommitOptions): Assignment {
    if (!rec.reviewerId) {
      throw new AssignmentError('no_eligible_reviewer', `No eligible reviewer for "${rec.taskId}"`);
    }
    this.checkApproval(rec.reviewerId, opts.approverId);
    const existing = this.openAssignment(rec.taskId);
    if (existing) {
      throw existing.committedAtVersion > rec.basedOnVersion
        ? new AssignmentError(
            'concurrent_assignment',
            `Task "${rec.taskId}" was assigned to ${existing.reviewerId} after this recommendation was made`,
          )
        : new AssignmentError(
            'duplicate_assignment',
            `Task "${rec.taskId}" is already assigned to ${existing.reviewerId}`,
          );
    }
    if (rec.basedOnVersion !== this.version && this.config.rejectStaleRecommendations) {
      throw new AssignmentError(
        'stale_workload',
        `Recommendation for "${rec.taskId}" was computed at version ${rec.basedOnVersion}, current is ${this.version}`,
      );
    }
    this.assertEligible(rec.taskId, rec.reviewerId);
    return this.record(
      rec.taskId,
      rec.reviewerId,
      opts.actorId,
      'assigned',
      opts.reason ?? rec.explanation[0],
      opts.approverId,
    );
  }

  /** Manual assignment path; still subject to every safeguard. */
  assign(taskId: string, reviewerId: string, opts: CommitOptions): Assignment {
    const task = this.getTask(taskId);
    return this.commit(
      {
        taskId,
        reviewerId,
        strategy: 'least_loaded',
        effortPoints: taskEffort(task, this.config),
        explanation: ['manual assignment'],
        candidates: [],
        basedOnVersion: this.version,
      },
      opts,
    );
  }

  startReview(taskId: string, actorId: string): void {
    const a = this.requireOpen(taskId);
    a.status = 'in_review';
    this.event(taskId, actorId, 'review_started', a.reviewerId, 'review started');
  }

  complete(taskId: string, actorId: string): void {
    const a = this.requireOpen(taskId);
    a.status = 'completed';
    this.event(taskId, actorId, 'completed', a.reviewerId, 'review completed');
  }

  reassign(taskId: string, opts: ReassignOptions): Assignment {
    if (!opts.reason?.trim())
      throw new AssignmentError('invalid_input', 'Reassignment needs a reason');
    const current = this.requireOpen(taskId);
    if (current.status === 'in_review' && !opts.confirmActiveReview) {
      throw new AssignmentError(
        'active_review',
        `Task "${taskId}" is under active review by ${current.reviewerId}; pass confirmActiveReview to move it`,
      );
    }
    let target = opts.toReviewerId;
    if (!target) {
      const rec = this.recommend(taskId, opts.strategy ?? 'least_loaded', [], [current.reviewerId]);
      if (!rec.reviewerId) {
        throw new AssignmentError(
          'no_eligible_reviewer',
          `No eligible reviewer to take "${taskId}"`,
        );
      }
      target = rec.reviewerId;
    }
    if (target === current.reviewerId) {
      throw new AssignmentError(
        'duplicate_assignment',
        `Task "${taskId}" is already with ${target}`,
      );
    }
    this.assertEligible(taskId, target);
    current.status = 'reassigned';
    return this.record(
      taskId,
      target,
      opts.actorId,
      'reassigned',
      `from ${current.reviewerId}: ${opts.reason}`,
    );
  }

  /**
   * Moves work off unavailable/departed reviewers and drains overloaded ones. Tasks under
   * active review are never moved here; they are reported for a human decision.
   */
  recoverCapacity(
    actorId: string,
    strategy: StrategyName = 'least_loaded',
  ): CapacityRecoveryResult {
    const result: CapacityRecoveryResult = {
      reassigned: [],
      skippedActiveReview: [],
      unassigned: [],
    };
    for (const reviewer of this.listReviewers()) {
      const gone = reviewer.availability === 'unavailable' || reviewer.availability === 'departed';
      if (!gone && !isOverloaded(this.workload(reviewer.reviewerId), this.config)) continue;
      const open = this.assignments
        .filter((a) => a.reviewerId === reviewer.reviewerId && isOpen(a))
        .sort((a, b) => a.effortPoints - b.effortPoints || a.taskId.localeCompare(b.taskId));
      for (const a of open) {
        if (!gone && !isOverloaded(this.workload(reviewer.reviewerId), this.config)) break;
        if (a.status === 'in_review') {
          result.skippedActiveReview.push({ taskId: a.taskId, reviewerId: a.reviewerId });
          continue;
        }
        const rec = this.recommend(a.taskId, strategy, [], [a.reviewerId]);
        if (rec.reviewerId) {
          this.reassign(a.taskId, {
            actorId,
            toReviewerId: rec.reviewerId,
            reason: gone ? `reviewer ${reviewer.availability}` : 'reviewer overloaded',
          });
          result.reassigned.push({ taskId: a.taskId, from: a.reviewerId, to: rec.reviewerId });
        } else {
          if (gone) {
            a.status = 'released';
            this.event(
              a.taskId,
              actorId,
              'released',
              a.reviewerId,
              `reviewer ${reviewer.availability}; no eligible replacement`,
            );
          }
          result.unassigned.push({ taskId: a.taskId, reasons: rec.explanation.slice(1) });
        }
      }
    }
    return result;
  }

  /** Tasks without an open or completed assignment, with the reason nobody can take them now. */
  unassignedTasks(): UnassignableTask[] {
    return this.listTasks()
      .filter(
        (t) =>
          !this.assignments.some(
            (a) => a.taskId === t.taskId && (isOpen(a) || a.status === 'completed'),
          ),
      )
      .map((t) => {
        const cands = this.eligibility(t.taskId);
        return {
          taskId: t.taskId,
          reasons: cands.some((c) => c.eligible)
            ? ['eligible reviewers exist; awaiting assignment']
            : cands.map((c) => `${c.reviewerId}: ${c.reasons.join('; ')}`),
        };
      });
  }

  private checkApproval(reviewerId: string, approverId?: string): void {
    if (!this.config.requireApproval) return;
    if (!approverId)
      throw new AssignmentError('approval_required', 'Assignment requires explicit approval');
    if (!this.config.approvers.includes(approverId) || approverId === reviewerId) {
      throw new AssignmentError(
        'approval_failed',
        `"${approverId}" may not approve this assignment`,
      );
    }
  }

  private assertEligible(taskId: string, reviewerId: string): void {
    const reviewer = this.getReviewer(reviewerId);
    const task = this.getTask(taskId);
    const res = evaluateEligibility(
      reviewer,
      task,
      this.workload(reviewerId),
      taskEffort(task, this.config),
      this.config,
    );
    if (res.eligible) return;
    const why = res.reasons.join('; ');
    if (reviewer.availability === 'unavailable' || reviewer.availability === 'departed') {
      throw new AssignmentError('reviewer_unavailable', `${reviewerId}: ${why}`);
    }
    if (
      res.reasons.some(
        (r) => r.startsWith('insufficient capacity') || r.startsWith('at task limit'),
      )
    ) {
      throw new AssignmentError('capacity_exceeded', `${reviewerId}: ${why}`);
    }
    throw new AssignmentError('ineligible_reviewer', `${reviewerId}: ${why}`);
  }

  private requireOpen(taskId: string): Assignment {
    this.getTask(taskId);
    const a = this.openAssignment(taskId);
    if (!a) throw new AssignmentError('not_found', `Task "${taskId}" has no open assignment`);
    return a;
  }

  private draft(taskId: string, reviewerId: string, effortPoints: number): Assignment {
    return {
      assignmentId: `sim-${taskId}`,
      taskId,
      reviewerId,
      status: 'active',
      effortPoints,
      assignedAt: this.clock(),
      committedAtVersion: this.version,
    };
  }

  private record(
    taskId: string,
    reviewerId: string,
    actorId: string,
    action: 'assigned' | 'reassigned',
    reason: string,
    approvedBy?: string,
  ): Assignment {
    this.version++;
    const a: Assignment = {
      assignmentId: `asg-${this.nextId++}`,
      taskId,
      reviewerId,
      status: 'active',
      effortPoints: taskEffort(this.getTask(taskId), this.config),
      assignedAt: this.clock(),
      committedAtVersion: this.version,
      approvedBy,
    };
    this.assignments.push(a);
    this.event(taskId, actorId, action, reviewerId, reason, approvedBy, false);
    return { ...a };
  }

  private event(
    taskId: string,
    actorId: string,
    action: AssignmentEvent['action'],
    reviewerId: string,
    reason: string,
    approvedBy?: string,
    bump = true,
  ): void {
    const list = this.history.get(taskId) ?? [];
    list.push({
      sequence: list.length,
      at: this.clock(),
      actorId,
      action,
      reviewerId,
      reason,
      approvedBy,
    });
    this.history.set(taskId, list);
    if (bump) this.version++;
  }
}
