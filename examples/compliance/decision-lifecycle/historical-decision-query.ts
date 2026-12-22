import { verifyIntegrity } from './event-integrity';
import { orderEvents, ReconstructionPoint, reconstructState } from './state-reconstructor';
import {
  EventReader,
  EvidenceRevisionRef,
  LifecycleEvent,
  LifecycleState,
  TransitionRule,
} from './types';

export interface IncompleteHistory {
  decisionId: string;
  kind: 'corrupted' | 'open';
  detail: string;
}

export class HistoricalDecisionQuery {
  constructor(
    private readonly reader: EventReader,
    private readonly rules?: readonly TransitionRule[],
  ) {}

  lifecycle(decisionId: string): LifecycleEvent[] {
    return orderEvents(this.reader.events(decisionId));
  }

  /** Decisions with an event in the inclusive period. */
  changedBetween(from: string, to: string): string[] {
    const [start, end] = [Date.parse(from), Date.parse(to)];
    return this.reader.decisionIds().filter((id) =>
      this.reader.events(id).some((e) => {
        const at = Date.parse(e.timestamp);
        return at >= start && at <= end;
      }),
    );
  }

  enteredState(state: LifecycleState): string[] {
    return this.reader
      .decisionIds()
      .filter((id) =>
        this.reader.events(id).some((e) => e.resultingState === state && e.previousState !== state),
      );
  }

  eventsForAppeal(appealId: string): LifecycleEvent[] {
    return this.reader
      .decisionIds()
      .flatMap((id) => this.lifecycle(id).filter((e) => e.references?.appealId === appealId));
  }

  /**
   * `corrupted` histories cannot be reconstructed or fail integrity checks.
   * `open` ones are sound but have not reached `closed`.
   */
  incompleteHistories(): IncompleteHistory[] {
    return this.reader.decisionIds().flatMap((decisionId): IncompleteHistory[] => {
      const events = this.reader.events(decisionId);
      const result = reconstructState(events, {}, this.rules);
      const integrity = verifyIntegrity(events);
      if (!result.safe || !integrity.valid) {
        const detail = [...result.problems, ...integrity.issues].map((p) => p.code);
        return [{ decisionId, kind: 'corrupted', detail: [...new Set(detail)].join(', ') }];
      }
      return result.state === 'closed'
        ? []
        : [{ decisionId, kind: 'open', detail: `Stopped at ${result.state}.` }];
    });
  }

  compareStates(decisionId: string, a: ReconstructionPoint, b: ReconstructionPoint) {
    const events = this.reader.events(decisionId);
    const before = reconstructState(events, a, this.rules);
    const after = reconstructState(events, b, this.rules);
    const seen = new Set(before.transitions.map((t) => t.eventId));
    return {
      decisionId,
      before: before.state,
      after: after.state,
      comparable: before.safe && after.safe,
      changed: before.state !== after.state,
      interveningEventIds: after.transitions.map((t) => t.eventId).filter((id) => !seen.has(id)),
    };
  }

  /** Events, evidence revisions, appeals and actors behind the current decision. */
  trace(decisionId: string) {
    const events = this.lifecycle(decisionId);
    const evidence = new Map<string, EvidenceRevisionRef>();
    for (const e of events) {
      for (const ref of e.references?.evidence ?? []) {
        evidence.set(`${ref.evidenceId}@${ref.revisionId}`, ref);
      }
    }
    const reviewTypes = ['evidence_review', 'human_approval', 'appeal_reconsideration'];
    return {
      decisionId,
      eventIds: events.map((e) => e.eventId),
      reviewEventIds: events.filter((e) => reviewTypes.includes(e.type)).map((e) => e.eventId),
      correctionEventIds: events.filter((e) => e.type === 'correction').map((e) => e.eventId),
      evidence: [...evidence.values()],
      appealIds: [...new Set(events.flatMap((e) => e.references?.appealId ?? []))],
      actorIds: [...new Set(events.map((e) => e.actorId))].sort(),
    };
  }
}
