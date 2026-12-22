import { createHash } from 'crypto';
import { LifecycleEvent, StateSnapshot, TrustedAnchor } from './types';

/** JSON with sorted object keys. `undefined` members are omitted. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object' && Object.getPrototypeOf(value)?.constructor?.name === 'Object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .filter((k) => object[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalize(object[k])}`)
      .join(',')}}`;
  }
  throw new TypeError('Value cannot be serialized canonically.');
}

export function eventDigest(event: Omit<LifecycleEvent, 'digest'> | LifecycleEvent): string {
  const content: Partial<LifecycleEvent> = { ...event };
  delete content.digest;
  return createHash('sha256').update(canonicalize(content)).digest('hex');
}

export type IntegrityIssueCode =
  | 'altered_event'
  | 'missing_event'
  | 'duplicated_event'
  | 'reordered_events'
  | 'broken_link'
  | 'anchor_mismatch'
  | 'snapshot_mismatch';

export interface IntegrityIssue {
  code: IntegrityIssueCode;
  sequence: number;
  eventId: string | null;
  explanation: string;
}

export interface IntegrityResult {
  valid: boolean;
  checkedEvents: number;
  anchorChecked: boolean;
  issues: IntegrityIssue[];
}

/** Verifies one decision's events, given in stored order. */
export function verifyIntegrity(
  events: readonly LifecycleEvent[],
  options: { anchor?: TrustedAnchor; snapshots?: readonly StateSnapshot[] } = {},
): IntegrityResult {
  const issues: IntegrityIssue[] = [];
  const issue = (
    code: IntegrityIssueCode,
    sequence: number,
    eventId: string | null,
    explanation: string,
  ): void => {
    issues.push({ code, sequence, eventId, explanation });
  };

  if (events.some((e, i) => i > 0 && e.sequence < events[i - 1].sequence)) {
    issue('reordered_events', 0, null, 'Stored order differs from sequence order.');
  }
  const sorted = [...events].sort(
    (a, b) => a.sequence - b.sequence || a.eventId.localeCompare(b.eventId),
  );
  const ids = new Set<string>();
  let previous: LifecycleEvent | undefined;
  for (const event of sorted) {
    const { sequence, eventId } = event;
    if (ids.has(eventId) || sequence === previous?.sequence) {
      issue('duplicated_event', sequence, eventId, 'Event id or sequence appears twice.');
    }
    ids.add(eventId);
    if (eventDigest(event) !== event.digest) {
      issue('altered_event', sequence, eventId, 'Content does not match the recorded digest.');
    }
    const expected = (previous?.sequence ?? 0) + 1;
    if (sequence > expected) {
      issue('missing_event', expected, null, `No event with sequence ${expected}.`);
    } else if (sequence === expected && event.previousDigest !== (previous?.digest ?? null)) {
      issue('broken_link', sequence, eventId, 'Does not link to the preceding digest.');
    }
    previous = event;
  }

  const { anchor, snapshots = [] } = options;
  if (anchor && sorted.find((e) => e.sequence === anchor.sequence)?.digest !== anchor.digest) {
    issue('anchor_mismatch', anchor.sequence, null, 'History disagrees with the trusted anchor.');
  }
  for (const snapshot of snapshots) {
    const at = sorted.find((e) => e.sequence === snapshot.sequence);
    if (at?.resultingState !== snapshot.state || at.decisionId !== snapshot.decisionId) {
      issue(
        'snapshot_mismatch',
        snapshot.sequence,
        at?.eventId ?? null,
        `Snapshot says ${snapshot.state}; history says ${at?.resultingState ?? 'nothing'}.`,
      );
    }
  }
  return {
    valid: issues.length === 0,
    checkedEvents: events.length,
    anchorChecked: !!anchor,
    issues,
  };
}
