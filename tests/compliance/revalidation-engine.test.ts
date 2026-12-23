import { executeRevalidation } from "../../examples/compliance/revalidation-engine";

describe("executeRevalidation", () => {
  const fixedNow = () => "2026-01-05T00:00:00Z";

  it("records a passed outcome", async () => {
    const outcome = await executeRevalidation(
      { taskId: "t-1", decisionId: "d-1", evidenceRevisionId: "ev-1-rev-1" },
      async () => true,
      fixedNow,
    );
    expect(outcome.status).toBe("passed");
    expect(outcome.attempts).toBe(1);
    expect(outcome.recordedAt).toBe("2026-01-05T00:00:00Z");
  });

  it("retries transient verifier errors up to maxRetries", async () => {
    let calls = 0;
    const outcome = await executeRevalidation(
      { taskId: "t-2", decisionId: "d-2", evidenceRevisionId: "ev-2-rev-1", maxRetries: 2 },
      async () => {
        calls += 1;
        if (calls < 2) throw new Error("rpc timeout");
        return true;
      },
      fixedNow,
    );
    expect(outcome.status).toBe("passed");
    expect(outcome.attempts).toBe(2);
  });

  it("records failure when retries are exhausted", async () => {
    const outcome = await executeRevalidation(
      { taskId: "t-3", decisionId: "d-3", evidenceRevisionId: "ev-3-rev-1", maxRetries: 1 },
      async () => {
        throw new Error("fatal");
      },
      fixedNow,
    );
    expect(outcome.status).toBe("failed");
    expect(outcome.attempts).toBe(2);
    expect(outcome.error).toBe("fatal");
  });
});
