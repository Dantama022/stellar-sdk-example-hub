import {
  EvidenceChangeTracker,
  scheduleRevalidations,
  type VerificationDecision,
  type VerificationRequirement,
} from "../../examples/compliance/evidence-change-tracker";

describe("EvidenceChangeTracker & scheduleRevalidations", () => {
  const requirements: VerificationRequirement[] = [
    { requirementId: "req-1", evidenceIds: ["ev-1"] },
    { requirementId: "req-2", evidenceIds: ["ev-2"] },
  ];
  const decisions: VerificationDecision[] = [
    { decisionId: "dec-1", requirementId: "req-1", status: "passed", completedAt: "2026-01-01T00:00:00Z" },
    { decisionId: "dec-2", requirementId: "req-2", status: "passed", completedAt: "2026-01-01T00:00:00Z" },
  ];

  it("tracks immutable revisions, ignores duplicate events, and schedules only affected decisions", () => {
    const tracker = new EvidenceChangeTracker();
    const rev1 = tracker.recordChange({
      eventId: "evt-1",
      evidenceId: "ev-1",
      changeType: "corrected",
      timestamp: "2026-01-02T00:00:00Z",
      reason: "Corrected hash",
    });
    expect(rev1).not.toBeNull();
    expect(tracker.recordChange({
      eventId: "evt-1",
      evidenceId: "ev-1",
      changeType: "corrected",
      timestamp: "2026-01-02T00:00:00Z",
      reason: "Duplicate",
    })).toBeNull();

    const tasks = scheduleRevalidations(rev1!, requirements, decisions);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.decisionId).toBe("dec-1");
    expect(tasks[0]?.action).toBe("immediate_revalidation");
  });

  it("preserves history on withdrawal and requires manual review", () => {
    const tracker = new EvidenceChangeTracker();
    const rev = tracker.recordChange({
      eventId: "evt-2",
      evidenceId: "ev-1",
      changeType: "withdrawn",
      timestamp: "2026-01-03T00:00:00Z",
      reason: "Source revoked",
    })!;
    expect(rev.withdrawn).toBe(true);
    const tasks = scheduleRevalidations(rev, requirements, decisions);
    expect(tasks[0]?.status).toBe("manual_review_required");
  });
});
