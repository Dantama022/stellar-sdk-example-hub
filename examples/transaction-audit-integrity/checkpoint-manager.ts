import { GENESIS_HASH } from './hash-chain';
import { verifyChain } from './integrity-verifier';
import { AuditCheckpoint, AuditEvent, IntegrityIssue } from './types';

export function createCheckpoint(
  events: AuditEvent[],
  createdAt: string = new Date().toISOString(),
): AuditCheckpoint {
  const last = events[events.length - 1];
  return {
    version: 1,
    sequence: last ? last.sequence : -1,
    eventCount: events.length,
    hash: last ? last.hash : GENESIS_HASH,
    createdAt,
  };
}

export function exportCheckpoint(checkpoint: AuditCheckpoint): string {
  return JSON.stringify(checkpoint, null, 2);
}

export function parseCheckpoint(json: string): AuditCheckpoint | undefined {
  try {
    const c = JSON.parse(json) as AuditCheckpoint;
    const ok =
      c.version === 1 &&
      Number.isInteger(c.sequence) &&
      Number.isInteger(c.eventCount) &&
      c.eventCount === c.sequence + 1 &&
      /^[0-9a-f]{64}$/.test(c.hash) &&
      typeof c.createdAt === 'string';
    return ok ? c : undefined;
  } catch {
    return undefined;
  }
}

export interface CheckpointVerification {
  /** Log is internally valid AND consistent with the checkpoint. */
  consistent: boolean;
  /** Log contains events appended after the checkpoint was taken. */
  extendedSinceCheckpoint: boolean;
  /** The checkpoint is older than the log's head (not an error). */
  outdated: boolean;
  issues: IntegrityIssue[];
}

/**
 * Verifies a log against a previously exported checkpoint. The checkpoint is
 * only meaningful as a trust anchor if it was stored OUTSIDE the system that
 * holds the log (different host, ticket, signed commit, WORM bucket...).
 */
export function verifyAgainstCheckpoint(
  events: AuditEvent[],
  checkpointJson: string | AuditCheckpoint,
): CheckpointVerification {
  const checkpoint =
    typeof checkpointJson === 'string' ? parseCheckpoint(checkpointJson) : checkpointJson;
  const issues: IntegrityIssue[] = [];
  if (!checkpoint) {
    issues.push({
      code: 'CHECKPOINT_MALFORMED',
      severity: 'error',
      message: 'Checkpoint is not valid JSON or is missing required fields',
    });
    return { consistent: false, extendedSinceCheckpoint: false, outdated: false, issues };
  }

  issues.push(...verifyChain(events).issues);

  if (events.length < checkpoint.eventCount) {
    issues.push({
      code: 'CHECKPOINT_AHEAD_OF_LOG',
      severity: 'error',
      message: `Checkpoint covers ${checkpoint.eventCount} events but the log has ${events.length}; the log was truncated or replaced`,
    });
  } else if (checkpoint.eventCount > 0) {
    const anchor = events[checkpoint.sequence];
    if (!anchor || anchor.hash !== checkpoint.hash) {
      issues.push({
        code: 'CHECKPOINT_MISMATCH',
        severity: 'error',
        sequence: checkpoint.sequence,
        eventId: anchor?.eventId,
        message:
          'Event hash at the checkpoint sequence differs from the checkpoint; history before the checkpoint was changed',
      });
    }
  }

  const extended = events.length > checkpoint.eventCount;
  return {
    consistent: !issues.some((i) => i.severity === 'error'),
    extendedSinceCheckpoint: extended,
    outdated: extended,
    issues,
  };
}
