import { StrKey } from '@stellar/stellar-sdk';
import { eventDigest } from './event-integrity';
import { checkTransition, DEFAULT_TRANSITION_RULES } from './lifecycle-transition-validator';
import {
  DecisionRecord,
  EventReader,
  LifecycleEvent,
  LifecycleEventInput,
  RejectedEvent,
  TransitionRule,
} from './types';

export type AppendResult =
  { accepted: true; event: LifecycleEvent } | { accepted: false; rejection: RejectedEvent };

function fieldProblem(input: LifecycleEventInput): string | null {
  for (const field of ['eventId', 'decisionId', 'type', 'timestamp', 'actorId'] as const) {
    if (typeof input[field] !== 'string' || !input[field].trim()) return `Missing ${field}.`;
  }
  if (!input.resultingState || input.previousState === undefined) {
    return 'Previous and resulting state are required.';
  }
  if (Number.isNaN(Date.parse(input.timestamp))) return 'Timestamp is not a valid date.';
  if (input.references?.evidence?.some((e) => !e.evidenceId || !e.revisionId)) {
    return 'Evidence references need an id and a revision id.';
  }
  const values = Object.values(input.metadata ?? {});
  if (values.some((v) => typeof v !== 'string' || StrKey.isValidEd25519SecretSeed(v.trim()))) {
    return 'Metadata values must be strings and must not contain secret keys.';
  }
  return null;
}

/**
 * In-memory, append-only event store. There is no update or delete operation, and
 * reads return copies. This guards against ordinary rewriting by callers only.
 */
export class LifecycleEventStore implements EventReader {
  private readonly log = new Map<string, LifecycleEvent[]>();
  private readonly eventIds = new Set<string>();
  private readonly rejected: RejectedEvent[] = [];

  constructor(private readonly rules: readonly TransitionRule[] = DEFAULT_TRANSITION_RULES) {}

  append(input: LifecycleEventInput): AppendResult {
    const history = this.log.get(input.decisionId) ?? [];
    const head = history[history.length - 1];
    const reason =
      fieldProblem(input) ??
      (this.eventIds.has(input.eventId) ? `Duplicate event id ${input.eventId}.` : null) ??
      checkTransition(input, head?.resultingState ?? null, this.rules) ??
      (input.type === 'correction' && !history.some((e) => e.eventId === input.correctsEventId)
        ? 'The corrected event is not part of this decision.'
        : null);
    if (reason) {
      const rejection = { eventId: input.eventId, decisionId: input.decisionId, reason };
      this.rejected.push(rejection);
      return { accepted: false, rejection: { ...rejection } };
    }

    // Ordering and digest fields always come from the store, never from the caller.
    const content = {
      ...structuredClone(input),
      sequence: history.length + 1,
      previousDigest: head?.digest ?? null,
    };
    delete (content as Partial<LifecycleEvent>).digest;
    const event: LifecycleEvent = { ...content, digest: eventDigest(content) };
    this.log.set(input.decisionId, [...history, event]);
    this.eventIds.add(input.eventId);
    return { accepted: true, event: structuredClone(event) };
  }

  decisionIds(): string[] {
    return [...this.log.keys()].sort();
  }

  events(decisionId: string): LifecycleEvent[] {
    return structuredClone(this.log.get(decisionId) ?? []);
  }

  record(decisionId: string): DecisionRecord | undefined {
    const head = this.log.get(decisionId)?.at(-1);
    return (
      head && {
        decisionId,
        state: head.resultingState,
        sequence: head.sequence,
        headDigest: head.digest,
      }
    );
  }

  /** Attempts that were refused. They are not lifecycle events. */
  rejections(decisionId?: string): RejectedEvent[] {
    return structuredClone(this.rejected.filter((r) => !decisionId || r.decisionId === decisionId));
  }
}

/** Wraps an exported history, which may be incomplete or corrupted, for querying. */
export function readerFromEvents(events: readonly LifecycleEvent[]): EventReader {
  const copy = structuredClone([...events]);
  return {
    decisionIds: () => [...new Set(copy.map((e) => e.decisionId))].sort(),
    events: (id) => structuredClone(copy.filter((e) => e.decisionId === id)),
  };
}
