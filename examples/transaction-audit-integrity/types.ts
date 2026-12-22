/**
 * Types for the transaction-workflow audit log (ISSUE-474).
 *
 * An audit event is an application-level record. Its `hash` links it to the
 * previous event; it does NOT prove who wrote it or when (see README).
 */

export type MetadataValue = string | number | boolean | null;
export type AuditMetadata = Record<string, MetadataValue>;

export type WorkflowStage =
  | 'preparation'
  | 'validation'
  | 'simulation'
  | 'approval'
  | 'signing'
  | 'submission'
  | 'confirmation';

export type AuditOutcome = 'started' | 'succeeded' | 'failed' | 'skipped';

/** What a caller supplies. Sequence, prevHash and hash are assigned on append. */
export interface AuditEventInput {
  eventId: string;
  workflowId: string;
  eventType: string;
  stage: WorkflowStage;
  outcome: AuditOutcome;
  /** ISO-8601 UTC, e.g. 2026-01-01T00:00:00.000Z. Supplied by the application. */
  timestamp: string;
  metadata?: AuditMetadata;
  /** Optional Stellar transaction hash (64 hex chars) this event refers to. */
  txHash?: string;
}

export interface AuditEvent {
  eventId: string;
  sequence: number;
  workflowId: string;
  eventType: string;
  stage: WorkflowStage;
  outcome: AuditOutcome;
  timestamp: string;
  metadata: AuditMetadata;
  txHash?: string;
  prevHash: string;
  hash: string;
}

export type IssueCode =
  | 'MALFORMED_EVENT'
  | 'HASH_MISMATCH'
  | 'PREV_HASH_BROKEN'
  | 'GENESIS_INVALID'
  | 'SEQUENCE_GAP'
  | 'SEQUENCE_REORDERED'
  | 'DUPLICATE_EVENT_ID'
  | 'TIMESTAMP_REGRESSION'
  | 'CHECKPOINT_MISMATCH'
  | 'CHECKPOINT_AHEAD_OF_LOG'
  | 'CHECKPOINT_MALFORMED';

export interface IntegrityIssue {
  code: IssueCode;
  severity: 'error' | 'warning';
  /** Affected event; absent for log-level issues (e.g. truncation). */
  eventId?: string;
  sequence?: number;
  /** Explanation. Never contains metadata values or other payloads. */
  message: string;
}

export interface VerificationResult {
  /** True only when there are no error-severity issues. */
  valid: boolean;
  eventsChecked: number;
  issues: IntegrityIssue[];
  /** Always false: a valid chain is not proof of authenticity (see README). */
  provesAuthenticity: false;
}

export interface AuditCheckpoint {
  version: 1;
  /** Sequence of the newest event covered, or -1 for an empty log. */
  sequence: number;
  eventCount: number;
  /** Hash of the newest event, or the genesis hash for an empty log. */
  hash: string;
  createdAt: string;
}
