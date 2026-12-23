export type ExecutionStatus = "passed" | "failed" | "skipped" | "retry_scheduled";

export interface RevalidationExecutionInput {
  readonly taskId: string;
  readonly decisionId: string;
  readonly evidenceRevisionId: string;
  readonly maxRetries?: number;
}

export interface RevalidationOutcome {
  readonly outcomeId: string;
  readonly taskId: string;
  readonly decisionId: string;
  readonly evidenceRevisionId: string;
  readonly status: ExecutionStatus;
  readonly attempts: number;
  readonly recordedAt: string;
  readonly error?: string;
}

export async function executeRevalidation(
  input: RevalidationExecutionInput,
  verifier: (taskId: string) => Promise<boolean>,
  now: () => string = () => new Date().toISOString(),
): Promise<RevalidationOutcome> {
  const maxRetries = input.maxRetries ?? 1;
  let attempts = 0;
  let lastError: string | undefined;

  while (attempts <= maxRetries) {
    attempts += 1;
    try {
      const passed = await verifier(input.taskId);
      return Object.freeze({
        outcomeId: `outcome-${input.taskId}-${attempts}`,
        taskId: input.taskId,
        decisionId: input.decisionId,
        evidenceRevisionId: input.evidenceRevisionId,
        status: passed ? "passed" : "failed",
        attempts,
        recordedAt: now(),
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return Object.freeze({
    outcomeId: `outcome-${input.taskId}-${attempts}`,
    taskId: input.taskId,
    decisionId: input.decisionId,
    evidenceRevisionId: input.evidenceRevisionId,
    status: "failed",
    attempts,
    recordedAt: now(),
    error: lastError,
  });
}
