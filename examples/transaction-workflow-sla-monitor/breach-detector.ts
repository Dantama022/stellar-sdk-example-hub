import { BreachRecord, StageEvaluation } from './types';

/**
 * Turns evaluations into breach records, once. A breach is identified by
 * workflow + stage + policy version, so re-running evaluation (e.g. every
 * minute while a stage stays overdue) never re-reports it. Multiple stages of
 * one workflow can each breach.
 */
export class BreachDetector {
  private readonly seen = new Map<string, BreachRecord>();

  detect(evaluations: StageEvaluation[]): BreachRecord[] {
    const fresh: BreachRecord[] = [];
    for (const e of evaluations) {
      if (e.outcome !== 'breached' && e.outcome !== 'completed_after_sla') continue;
      const key = `${e.workflowId}|${e.stage}|${e.policyId}@${e.policyVersion}`;
      const existing = this.seen.get(key);
      if (existing) {
        // A pending breach that later completes is the same breach: update, don't re-announce.
        if (existing.completionStatus === 'pending' && e.completed) {
          this.seen.set(key, {
            ...existing,
            actualMs: e.actualMs as number,
            completionStatus: 'completed',
          });
        }
        continue;
      }
      const record: BreachRecord = {
        breachKey: key,
        workflowId: e.workflowId,
        workflowType: e.workflowType,
        policyId: e.policyId,
        policyVersion: e.policyVersion,
        stage: e.stage,
        expectedMs: e.expectedMs,
        actualMs: e.actualMs as number,
        severity: e.severity ?? 'minor',
        detectedAt: e.evaluatedAt,
        completionStatus: e.completed ? 'completed' : 'pending',
        ...(e.errorClass ? { errorClass: e.errorClass } : {}),
      };
      this.seen.set(key, record);
      fresh.push({ ...record });
    }
    return fresh;
  }

  all(): BreachRecord[] {
    return [...this.seen.values()].map((b) => ({ ...b }));
  }
}
