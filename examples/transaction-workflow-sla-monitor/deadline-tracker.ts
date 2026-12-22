export function parseTime(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string' && value.trim()) {
    const t = Date.parse(value);
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

export interface Deadline {
  startedAt: number;
  deadlineAt: number;
  elapsedMs: number;
  remainingMs: number;
  /** Strictly past the deadline. Exactly at the deadline is NOT overdue. */
  overdue: boolean;
}

/** Elapsed/remaining for a stage that started at `startedAt`. Returns undefined for impossible input. */
export function trackDeadline(
  startedAt: number,
  maxDurationMs: number,
  nowMs: number,
): Deadline | undefined {
  if (nowMs < startedAt) return undefined; // start is in the future: clock inconsistency
  const elapsedMs = nowMs - startedAt;
  return {
    startedAt,
    deadlineAt: startedAt + maxDurationMs,
    elapsedMs,
    remainingMs: maxDurationMs - elapsedMs,
    overdue: elapsedMs > maxDurationMs,
  };
}
