export type ReviewActionType =
  | "approve"
  | "reject"
  | "request_evidence"
  | "return_for_revalidation"
  | "escalate";

export type ReviewStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "evidence_requested"
  | "returned"
  | "escalated";

export interface ReviewerDecision {
  readonly reviewerId: string;
  readonly reviewerRole: string;
  readonly action: ReviewActionType;
  readonly timestamp: string;
  readonly reason: string;
}

export interface ReviewRequest {
  readonly requestId: string;
  readonly decisionId: string;
  readonly authorId: string;
  readonly requiredApprovals: number;
  readonly allowedRoles: readonly string[];
  readonly deadlineAt: string;
  status: ReviewStatus;
  readonly decisions: ReviewerDecision[];
}

export function submitReviewDecision(
  request: ReviewRequest,
  decision: ReviewerDecision,
): ReviewRequest {
  if (request.status === "approved" || request.status === "rejected") {
    throw new Error("Completed review requests cannot be modified");
  }
  if (decision.reviewerId === request.authorId) {
    throw new Error("Separation-of-duties violation: author cannot review own decision");
  }
  if (!request.allowedRoles.includes(decision.reviewerRole)) {
    throw new Error("Unauthorized reviewer role");
  }

  request.decisions.push(Object.freeze({ ...decision }));

  if (decision.action === "reject") {
    request.status = "rejected";
  } else if (decision.action === "request_evidence") {
    request.status = "evidence_requested";
  } else if (decision.action === "return_for_revalidation") {
    request.status = "returned";
  } else if (decision.action === "escalate") {
    request.status = "escalated";
  } else if (decision.action === "approve") {
    const approvals = new Set(
      request.decisions.filter((d) => d.action === "approve").map((d) => d.reviewerId),
    );
    if (approvals.size >= request.requiredApprovals) {
      request.status = "approved";
    }
  }

  return request;
}
