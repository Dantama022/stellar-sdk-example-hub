import {
  submitReviewDecision,
  type ReviewRequest,
} from "../../examples/compliance/review-workflow";

describe("submitReviewDecision", () => {
  const makeRequest = (requiredApprovals = 1): ReviewRequest => ({
    requestId: "req-1",
    decisionId: "dec-1",
    authorId: "author-1",
    requiredApprovals,
    allowedRoles: ["compliance_officer", "senior_reviewer"],
    deadlineAt: "2026-01-10T00:00:00Z",
    status: "pending",
    decisions: [],
  });

  it("enforces separation of duties and role authorization", () => {
    const req = makeRequest();
    expect(() =>
      submitReviewDecision(req, {
        reviewerId: "author-1",
        reviewerRole: "compliance_officer",
        action: "approve",
        timestamp: "2026-01-07T00:00:00Z",
        reason: "Self-approve",
      }),
    ).toThrow("Separation-of-duties");

    expect(() =>
      submitReviewDecision(req, {
        reviewerId: "rev-1",
        reviewerRole: "guest",
        action: "approve",
        timestamp: "2026-01-07T00:00:00Z",
        reason: "Unauthorized",
      }),
    ).toThrow("Unauthorized");
  });

  it("supports multi-reviewer approval and completed review immutability", () => {
    const req = makeRequest(2);
    submitReviewDecision(req, {
      reviewerId: "rev-1",
      reviewerRole: "compliance_officer",
      action: "approve",
      timestamp: "2026-01-07T00:00:00Z",
      reason: "LGTM",
    });
    expect(req.status).toBe("pending");

    submitReviewDecision(req, {
      reviewerId: "rev-2",
      reviewerRole: "senior_reviewer",
      action: "approve",
      timestamp: "2026-01-07T01:00:00Z",
      reason: "Approved",
    });
    expect(req.status).toBe("approved");

    expect(() =>
      submitReviewDecision(req, {
        reviewerId: "rev-3",
        reviewerRole: "senior_reviewer",
        action: "reject",
        timestamp: "2026-01-07T02:00:00Z",
        reason: "Too late",
      }),
    ).toThrow("Completed review requests");
  });
});
