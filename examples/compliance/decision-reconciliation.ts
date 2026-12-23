export type DecisionStatus = "passed" | "failed";

export interface ReconciledDecision {
  readonly decisionId: string;
  readonly previousStatus: DecisionStatus;
  readonly revalidatedStatus: DecisionStatus;
  readonly consistent: boolean;
  readonly requiresHumanReview: boolean;
  readonly reconciledAt: string;
  readonly reason: string;
}

export function reconcileDecision(
  decisionId: string,
  previousStatus: DecisionStatus,
  revalidatedStatus: DecisionStatus,
  reconciledAt: string,
): ReconciledDecision {
  const consistent = previousStatus === revalidatedStatus;
  const requiresHumanReview = !consistent || revalidatedStatus === "failed";
  const reason = consistent
    ? `Decision ${decisionId} remains ${revalidatedStatus}`
    : `Decision ${decisionId} drifted from ${previousStatus} to ${revalidatedStatus}`;

  return Object.freeze({
    decisionId,
    previousStatus,
    revalidatedStatus,
    consistent,
    requiresHumanReview,
    reconciledAt,
    reason,
  });
}
