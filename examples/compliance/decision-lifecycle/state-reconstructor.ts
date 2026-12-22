import { checkTransition, DEFAULT_TRANSITION_RULES } from './lifecycle-transition-validator';
import { LifecycleEvent, LifecycleState, StateTransition, TransitionRule } from './types';

export interface ReconstructionPoint {
  sequence?: number;
  timestamp?: string;
}

export interface ReconstructionProblem {
  code:
    | 'empty_history'
    | 'mixed_decisions'
    | 'duplicate_event_id'
    | 'ambiguous_ordering'
    | 'missing_sequence'
    | 'invalid_transition';
  sequence: number;
  explanation: string;
}

export interface Reconstruction {
  safe: boolean;
  /** `null` when the history cannot be reconstructed safely. */
  state: LifecycleState | null;
  /** State after the last event before the first problem. */
  lastSafeState: LifecycleState | null;
  transitions: StateTransition[];
  problems: ReconstructionProblem[];
  warnings: string[];
}

/** Explicit order: sequence, then event id. Timestamps never decide order. */
export function orderEvents(events: readonly LifecycleEvent[]): LifecycleEvent[] {
  return [...events].sort((a, b) => a.sequence - b.sequence || a.eventId.localeCompare(b.eventId));
}

export function reconstructState(
  events: readonly LifecycleEvent[],
  point: ReconstructionPoint = {},
  rules: readonly TransitionRule[] = DEFAULT_TRANSITION_RULES,
): Reconstruction {
  const problems: ReconstructionProblem[] = [];
  const warnings: string[] = [];
  const problem = (
    code: ReconstructionProblem['code'],
    sequence: number,
    explanation: string,
  ): void => {
    problems.push({ code, sequence, explanation });
  };

  let selected = orderEvents(events);
  if (point.sequence !== undefined) {
    selected = selected.filter((e) => e.sequence <= point.sequence!);
  }
  if (point.timestamp !== undefined) {
    const limit = Date.parse(point.timestamp);
    if (Number.isNaN(limit)) throw new TypeError(`Invalid timestamp: ${point.timestamp}`);
    const included = selected.map((e) => Date.parse(e.timestamp) <= limit);
    const last = included.lastIndexOf(true);
    const skipped = included.indexOf(false);
    if (skipped !== -1 && skipped < last) {
      problem(
        'ambiguous_ordering',
        selected[skipped].sequence,
        'Timestamps disagree with sequence order around the requested time.',
      );
    }
    selected = selected.slice(0, last + 1);
  }
  if (selected.length === 0) {
    problem('empty_history', 0, 'No events at the requested point.');
  }

  const transitions: StateTransition[] = [];
  const ids = new Set<string>();
  let state: LifecycleState | null = null;
  let lastSafeState: LifecycleState | null = null;
  let previous: LifecycleEvent | undefined;
  for (const event of selected) {
    const { sequence, eventId } = event;
    if (event.decisionId !== selected[0].decisionId) {
      problem('mixed_decisions', sequence, `Event ${eventId} belongs to another decision.`);
    }
    if (ids.has(eventId)) problem('duplicate_event_id', sequence, `Duplicate id ${eventId}.`);
    if (sequence === previous?.sequence) {
      problem('ambiguous_ordering', sequence, `Two events share sequence ${sequence}.`);
    } else if (sequence !== (previous?.sequence ?? 0) + 1) {
      problem('missing_sequence', (previous?.sequence ?? 0) + 1, `Sequence jumps to ${sequence}.`);
    }
    const invalid = checkTransition(event, state, rules);
    if (invalid) problem('invalid_transition', sequence, `${eventId}: ${invalid}`);
    if (event.type === 'correction' && !ids.has(event.correctsEventId ?? '')) {
      problem('invalid_transition', sequence, `${eventId} corrects an event not in the history.`);
    }
    ids.add(eventId);
    if (previous && Date.parse(event.timestamp) < Date.parse(previous.timestamp)) {
      warnings.push(`${eventId} is timestamped before ${previous.eventId}; sequence order used.`);
    }
    transitions.push({
      eventId,
      sequence,
      from: event.previousState,
      to: event.resultingState,
      at: event.timestamp,
    });
    state = event.resultingState;
    if (problems.length === 0) lastSafeState = state;
    previous = event;
  }

  const safe = problems.length === 0;
  return { safe, state: safe ? state : null, lastSafeState, transitions, problems, warnings };
}
