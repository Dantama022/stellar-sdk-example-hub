/** Types for workflow observability (ISSUE-472). Durations are milliseconds; times are epoch ms. */

export const WORKFLOW_STAGES = [
  'preparation',
  'validation',
  'simulation',
  'approval',
  'signing',
  'submission',
  'confirmation',
] as const;
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];
export type EventStatus = 'started' | 'completed' | 'failed' | 'retry' | 'recovered';

/** What an application emits. Only the listed fields are ever read; anything else is dropped. */
export interface RawLifecycleEvent {
  workflowId: string;
  stage: WorkflowStage;
  status: EventStatus;
  /** ISO string or epoch ms. Missing/invalid values are recorded as "unknown time", never guessed. */
  timestamp?: string | number;
  attempt?: number;
  workflowType?: string;
  errorCode?: string;
  errorMessage?: string;
}

export type ErrorCategory =
  | 'validation'
  | 'authorization'
  | 'simulation'
  | 'submission'
  | 'network'
  | 'confirmation_lookup'
  | 'persistence_recovery'
  | 'unknown';

export interface NormalizedEvent {
  key: string;
  workflowId: string;
  stage: WorkflowStage;
  status: EventStatus;
  attempt: number;
  workflowType: string;
  /** Epoch ms; undefined when the timestamp was missing or invalid. */
  timeMs?: number;
  errorCategory?: ErrorCategory;
  /** Redacted, truncated original reference (code or message), safe to display. */
  errorRef?: string;
}

/** A metric that may not be computable. `available: false` is NOT zero. */
export type Maybe<T> = ({ available: true } & T) | { available: false; reason: string };

export interface DurationStats {
  count: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export type WorkflowStatus = 'succeeded' | 'failed' | 'pending';

export interface Metrics {
  window: { fromMs?: number; toMs?: number };
  totalWorkflows: number;
  succeeded: number;
  failed: number;
  pending: number;
  stageDurations: Record<WorkflowStage, Maybe<DurationStats>>;
  /** Confirmation delay = submission completed -> confirmation completed. */
  confirmationDelay: Maybe<DurationStats>;
  retries: number;
  recoveries: number;
  workflowsWithRepeatedRecovery: number;
  errorsByCategory: Partial<Record<ErrorCategory, number>>;
  /** Failed ÷ finished (succeeded+failed); unavailable when nothing finished. */
  failureRate: Maybe<{ value: number }>;
  dataQuality: {
    eventsUsed: number;
    eventsWithoutTimestamp: number;
    incompleteStageDurations: number;
  };
}
