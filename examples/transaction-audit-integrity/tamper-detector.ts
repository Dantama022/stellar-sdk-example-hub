import { verifyChain } from './integrity-verifier';
import { AuditEvent, IntegrityIssue, IssueCode } from './types';

export type TamperCategory =
  | 'modified_content'
  | 'broken_link'
  | 'removed_events'
  | 'reordered_events'
  | 'duplicate_ids'
  | 'suspicious_timestamps'
  | 'malformed';

const CATEGORY: Record<IssueCode, TamperCategory> = {
  MALFORMED_EVENT: 'malformed',
  HASH_MISMATCH: 'modified_content',
  PREV_HASH_BROKEN: 'broken_link',
  GENESIS_INVALID: 'removed_events',
  SEQUENCE_GAP: 'removed_events',
  SEQUENCE_REORDERED: 'reordered_events',
  DUPLICATE_EVENT_ID: 'duplicate_ids',
  TIMESTAMP_REGRESSION: 'suspicious_timestamps',
  CHECKPOINT_MISMATCH: 'modified_content',
  CHECKPOINT_AHEAD_OF_LOG: 'removed_events',
  CHECKPOINT_MALFORMED: 'malformed',
};

export interface TamperReport {
  tamperingDetected: boolean;
  categories: Partial<Record<TamperCategory, IntegrityIssue[]>>;
  /** One line per affected event; never includes payload values. */
  summary: string[];
}

export function detectTampering(
  events: unknown[],
  extraIssues: IntegrityIssue[] = [],
): TamperReport {
  const issues = [...verifyChain(events).issues, ...extraIssues];
  const categories: TamperReport['categories'] = {};
  for (const issue of issues) {
    (categories[CATEGORY[issue.code]] ??= []).push(issue);
  }
  return {
    tamperingDetected: issues.some((i) => i.severity === 'error'),
    categories,
    summary: issues.map(
      (i) =>
        `[${i.severity}] ${i.code}${i.eventId ? ` event=${i.eventId}` : ''}${i.sequence !== undefined ? ` seq=${i.sequence}` : ''}: ${i.message}`,
    ),
  };
}

/**
 * When a TRUSTED reference copy exists, names the fields that differ. Returns
 * field names only, never values.
 */
export function changedFields(reference: AuditEvent, current: AuditEvent): string[] {
  const keys = new Set([...Object.keys(reference), ...Object.keys(current)]);
  return [...keys]
    .filter(
      (k) =>
        JSON.stringify((reference as unknown as Record<string, unknown>)[k]) !==
        JSON.stringify((current as unknown as Record<string, unknown>)[k]),
    )
    .sort();
}
