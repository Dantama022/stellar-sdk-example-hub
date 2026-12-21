import { verifyChain } from './integrity-verifier';
import { AuditEvent, WorkflowStage } from './types';

export interface TimelineEntry {
  sequence: number;
  eventId: string;
  timestamp: string;
  stage: WorkflowStage;
  eventType: string;
  outcome: string;
  txHash?: string;
  integrity: 'ok' | 'flagged';
}

export interface WorkflowTimeline {
  workflowId: string;
  /** Chain-level integrity of the WHOLE log (a workflow slice cannot be verified alone). */
  chainValid: boolean;
  entries: TimelineEntry[];
  missingStages: WorkflowStage[];
  /** Stages that appear before a stage that should precede them. */
  outOfOrderStages: WorkflowStage[];
  /** Business completeness is separate from chain integrity. */
  businessComplete: boolean;
  note: string;
}

export const DEFAULT_STAGES: WorkflowStage[] = [
  'preparation',
  'validation',
  'simulation',
  'approval',
  'signing',
  'submission',
  'confirmation',
];

export function inspectWorkflow(
  events: AuditEvent[],
  workflowId: string,
  expectedStages: WorkflowStage[] = DEFAULT_STAGES,
): WorkflowTimeline {
  const result = verifyChain(events);
  const flagged = new Set(
    result.issues.filter((i) => i.sequence !== undefined).map((i) => i.sequence),
  );
  const entries: TimelineEntry[] = events
    .filter((e) => e.workflowId === workflowId)
    .map((e) => ({
      sequence: e.sequence,
      eventId: e.eventId,
      timestamp: e.timestamp,
      stage: e.stage,
      eventType: e.eventType,
      outcome: e.outcome,
      ...(e.txHash ? { txHash: e.txHash } : {}),
      integrity: flagged.has(e.sequence) ? ('flagged' as const) : ('ok' as const),
    }));

  const succeeded = new Set(entries.filter((e) => e.outcome === 'succeeded').map((e) => e.stage));
  const missingStages = expectedStages.filter((s) => !succeeded.has(s));

  const firstSeen = new Map<WorkflowStage, number>();
  entries.forEach((e, i) => firstSeen.set(e.stage, firstSeen.get(e.stage) ?? i));
  const outOfOrderStages = expectedStages.filter((s, i) =>
    expectedStages
      .slice(i + 1)
      .some(
        (later) =>
          firstSeen.has(later) &&
          firstSeen.has(s) &&
          (firstSeen.get(later) as number) < (firstSeen.get(s) as number),
      ),
  );

  return {
    workflowId,
    chainValid: result.valid,
    entries,
    missingStages,
    outOfOrderStages,
    businessComplete:
      entries.length > 0 && missingStages.length === 0 && outOfOrderStages.length === 0,
    note: 'chainValid means the log is internally consistent; it does not prove the events are authentic, nor that the workflow was correct or complete.',
  };
}

/** Exports a workflow history as JSON. Refuses to label an unverified log as verified. */
export function exportVerifiedHistory(
  events: AuditEvent[],
  workflowId: string,
  expectedStages?: WorkflowStage[],
): string {
  const timeline = inspectWorkflow(events, workflowId, expectedStages);
  if (!timeline.chainValid) {
    throw new Error(
      'Refusing to export a "verified" history: the audit chain failed integrity verification',
    );
  }
  return JSON.stringify({ verifiedAgainst: 'local hash chain only', ...timeline }, null, 2);
}
