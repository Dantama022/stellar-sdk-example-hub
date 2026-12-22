# Compliance Evidence Retention Review Workload Balancing & Reviewer Capacity Planner (ISSUE-524)

Distributes compliance evidence retention review tasks across reviewers while accounting for
availability, qualifications, capacity, effort, priority and deadlines. Recommendations are
explainable and kept separate from execution; every commit re-checks safeguards.

> Application-level compliance operations only. Reviewer assignments are not Stellar ledger
> state, and nothing here submits transactions. All reviewers, tasks and evidence IDs are synthetic.

## Run

```bash
npx ts-node examples/compliance-reviewer-capacity/index.ts
npx jest tests/compliance-reviewer-capacity.test.ts tests/compliance-review-workload-balancing.test.ts --coverage=false
```

## Files

| File                           | Responsibility                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `types.ts`                     | Reviewer, task, assignment, workload, recommendation and report models                             |
| `reviewer-capacity.ts`         | Config defaults, validation, complexity-weighted effort, workload calculation, `AssignmentError`   |
| `reviewer-eligibility.ts`      | Eligibility with reasons, category requirements, specialized-review detection                      |
| `review-workload-balancing.ts` | Deterministic task ordering and the six selection strategies                                       |
| `review-assignment.ts`         | `ReviewAssignmentEngine`: recommend/plan (read-only), commit, reassign, capacity recovery, history |
| `reviewer-capacity-report.ts`  | Capacity planning report                                                                           |

## Configuration (`WorkloadConfig`)

| Key                             | Meaning                                                                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| `complexityWeight`              | Effort multiplier per complexity step: `effort = estimate * (1 + (complexity - 1) * weight)` |
| `deadlinePressureWindowHours`   | Tasks due inside this window count as upcoming deadline pressure                             |
| `overloadThresholdPct`          | Utilization above which a reviewer is overloaded                                             |
| `strategyWeights`               | Weights for the `weighted` strategy (utilization, high-priority share, deadline pressure)    |
| `categoryRequirements`          | Per-category required qualifications and/or roles                                            |
| `requireApproval` / `approvers` | Commit needs an approver from the list who is not the assignee                               |
| `rejectStaleRecommendations`    | Reject (instead of re-evaluate) recommendations made on an older version                     |

Workload is measured in effort points, not task counts; `maxActiveTasks` is an additional hard cap.

## Strategies

`least_loaded`, `weighted`, `priority_aware`, `deadline_aware`, `category_based`,
`capacity_constrained` (best fit). Ties break on `reviewerId`; batch plans order tasks by priority
then deadline (deadline first for `deadline_aware`), so the same input always gives the same plan.

## Safeguards

- Eligibility is evaluated again at commit time; an unavailable reviewer, missing qualification or
  exhausted capacity fails with `reviewer_unavailable`, `ineligible_reviewer` or `capacity_exceeded`.
- An engine `version` increases on every change. A commit for a task assigned after the
  recommendation was made fails with `concurrent_assignment`; re-assigning an assigned task fails
  with `duplicate_assignment`; with `rejectStaleRecommendations` any older recommendation fails
  with `stale_workload`. Strict mode is per-commit: after one commit from a `plan()`, the rest of
  that plan is stale, so re-plan between commits.
- Reassignment requires a reason, keeps the previous assignment (status `reassigned`) and appends
  to the task history. Tasks under active review are never moved silently: `reassign` needs
  `confirmActiveReview`, and `recoverCapacity` reports them in `skippedActiveReview`.
- Tasks with no eligible reviewer are reported with per-reviewer reasons rather than dropped.

## Limitations

In-memory only; a real deployment would put the version check in the database (e.g. a
conditional update) and persist history. Reports contain IDs and effort figures only, never
evidence contents.
