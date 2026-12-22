import { computeEventHash, expectedPrevHash, GENESIS_HASH } from './hash-chain';
import { AuditEvent, IntegrityIssue, VerificationResult } from './types';

const HEX64 = /^[0-9a-f]{64}$/;
const short = (h: unknown): string => (typeof h === 'string' ? h.slice(0, 12) : String(h));

function isWellFormed(e: unknown): e is AuditEvent {
  if (!e || typeof e !== 'object') return false;
  const ev = e as Record<string, unknown>;
  return (
    typeof ev.eventId === 'string' &&
    Number.isInteger(ev.sequence) &&
    typeof ev.workflowId === 'string' &&
    typeof ev.eventType === 'string' &&
    typeof ev.stage === 'string' &&
    typeof ev.outcome === 'string' &&
    typeof ev.timestamp === 'string' &&
    !!ev.metadata &&
    typeof ev.metadata === 'object' &&
    typeof ev.prevHash === 'string' &&
    typeof ev.hash === 'string' &&
    HEX64.test(ev.hash) &&
    HEX64.test(ev.prevHash)
  );
}

/**
 * Re-computes every hash and checks continuity. Pure function: it never
 * mutates the log and never includes metadata values in its output.
 */
export function verifyChain(events: unknown[]): VerificationResult {
  const issues: IntegrityIssue[] = [];
  const seenIds = new Map<string, number>();
  let previous: AuditEvent | undefined;

  events.forEach((raw, index) => {
    if (!isWellFormed(raw)) {
      issues.push({
        code: 'MALFORMED_EVENT',
        severity: 'error',
        sequence: index,
        message: `Record at position ${index} is missing required fields or has an invalid hash format`,
      });
      return;
    }
    const e = raw;
    const at = { eventId: e.eventId, sequence: e.sequence };

    if (seenIds.has(e.eventId)) {
      issues.push({
        code: 'DUPLICATE_EVENT_ID',
        severity: 'error',
        ...at,
        message: `Event id appears more than once (first at position ${seenIds.get(e.eventId)})`,
      });
    } else {
      seenIds.set(e.eventId, index);
    }

    // 1. Recompute the event's own hash from its recorded content.
    const { hash, ...unsigned } = e;
    if (computeEventHash(unsigned) !== hash) {
      issues.push({
        code: 'HASH_MISMATCH',
        severity: 'error',
        ...at,
        message:
          'Recorded hash does not match the event content (content, timestamp or workflow id was changed, or the hash is invalid)',
      });
    }

    // 2. Link to predecessor.
    if (!previous) {
      if (e.prevHash !== GENESIS_HASH) {
        issues.push({
          code: 'GENESIS_INVALID',
          severity: 'error',
          ...at,
          message:
            'First event does not reference the genesis hash (earlier events may have been removed)',
        });
      }
    } else if (e.prevHash !== expectedPrevHash(previous)) {
      issues.push({
        code: 'PREV_HASH_BROKEN',
        severity: 'error',
        ...at,
        message: `previousHash ${short(e.prevHash)}… does not match the preceding event's hash ${short(previous.hash)}…`,
      });
    }

    // 3. Ordering and continuity by sequence number.
    if (previous) {
      if (e.sequence <= previous.sequence) {
        issues.push({
          code: 'SEQUENCE_REORDERED',
          severity: 'error',
          ...at,
          message: `Sequence ${e.sequence} follows ${previous.sequence}; records are reordered or repeated`,
        });
      } else if (e.sequence !== previous.sequence + 1) {
        const missing = e.sequence - previous.sequence - 1;
        issues.push({
          code: 'SEQUENCE_GAP',
          severity: 'error',
          ...at,
          message: `${missing} event(s) missing between sequence ${previous.sequence} and ${e.sequence}`,
        });
      }
      if (Date.parse(e.timestamp) < Date.parse(previous.timestamp)) {
        issues.push({
          code: 'TIMESTAMP_REGRESSION',
          severity: 'warning',
          ...at,
          message: 'Timestamp is earlier than the preceding event (clock skew or edited timestamp)',
        });
      }
    } else if (e.sequence !== 0) {
      issues.push({
        code: 'SEQUENCE_GAP',
        severity: 'error',
        ...at,
        message: `Log starts at sequence ${e.sequence}; ${e.sequence} earlier event(s) missing`,
      });
    }

    previous = e;
  });

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    eventsChecked: events.length,
    issues,
    provesAuthenticity: false,
  };
}
