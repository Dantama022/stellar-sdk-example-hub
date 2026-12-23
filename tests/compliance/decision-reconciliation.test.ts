import { reconcileDecision } from "../../examples/compliance/decision-reconciliation";

describe("reconcileDecision", () => {
  it("marks consistent passing decisions as not requiring human review", () => {
    const res = reconcileDecision("dec-1", "passed", "passed", "2026-01-06T00:00:00Z");
    expect(res.consistent).toBe(true);
    expect(res.requiresHumanReview).toBe(false);
  });

  it("flags drifted or failed decisions for human review", () => {
    const drifted = reconcileDecision("dec-2", "passed", "failed", "2026-01-06T00:00:00Z");
    expect(drifted.consistent).toBe(false);
    expect(drifted.requiresHumanReview).toBe(true);
    expect(drifted.reason).toContain("drifted");
  });
});
