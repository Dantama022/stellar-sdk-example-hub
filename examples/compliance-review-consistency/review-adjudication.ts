import { ReviewConsistencyError, uniq, validateDecisions } from './review-decision-consistency';
import {
  AdjudicationCase,
  AdjudicationDecision,
  Disagreement,
  ReviewDecision,
  ReviewOutcome,
  REVIEW_OUTCOMES,
} from './types';

/**
 * Independent adjudication. Original decisions are stored as frozen copies and never edited;
 * the adjudication outcome lives on the case alongside them.
 */
export class AdjudicationManager {
  private readonly originals = new Map<string, ReviewDecision>();
  private readonly cases = new Map<string, AdjudicationCase>();
  private nextId = 1;

  constructor(
    decisions: ReviewDecision[],
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {
    for (const d of validateDecisions(decisions)) this.originals.set(d.reviewId, d);
  }

  getOriginal(reviewId: string): ReviewDecision {
    const d = this.originals.get(reviewId);
    if (!d) throw new ReviewConsistencyError('not_found', `Unknown review "${reviewId}"`);
    return d;
  }

  listCases(): AdjudicationCase[] {
    return [...this.cases.values()].map((c) => structuredClone(c));
  }

  flag(disagreement: Disagreement, actorId: string): AdjudicationCase {
    if (
      [...this.cases.values()].some(
        (c) => c.disagreementId === disagreement.disagreementId && c.status !== 'closed',
      )
    ) {
      throw new ReviewConsistencyError(
        'duplicate_adjudication',
        `Disagreement "${disagreement.disagreementId}" is already flagged`,
      );
    }
    disagreement.reviewIds.forEach((id) => this.getOriginal(id));
    const c: AdjudicationCase = {
      caseId: `adj-${this.nextId++}`,
      disagreementId: disagreement.disagreementId,
      reviewIds: [...disagreement.reviewIds],
      status: 'open',
      events: [],
    };
    this.cases.set(c.caseId, c);
    this.event(c, actorId, 'flagged', disagreement.explanation);
    return structuredClone(c);
  }

  assign(caseId: string, adjudicatorId: string, actorId: string): AdjudicationCase {
    const c = this.get(caseId);
    if (c.status !== 'open' && c.status !== 'assigned') {
      throw new ReviewConsistencyError('invalid_transition', `Case "${caseId}" is ${c.status}`);
    }
    if (this.originalReviewers(c).includes(adjudicatorId)) {
      throw new ReviewConsistencyError(
        'not_independent',
        `${adjudicatorId} made one of the original decisions`,
      );
    }
    c.adjudicatorId = adjudicatorId;
    c.status = 'assigned';
    this.event(c, actorId, 'assigned', `adjudicator ${adjudicatorId}`);
    return structuredClone(c);
  }

  decide(
    caseId: string,
    input: Omit<AdjudicationDecision, 'decidedAt' | 'confirmedReviewIds' | 'overriddenReviewIds'>,
  ): AdjudicationCase {
    const c = this.get(caseId);
    if (c.decision) {
      throw new ReviewConsistencyError(
        'duplicate_adjudication',
        `Case "${caseId}" already has an adjudication decision`,
      );
    }
    if (c.status !== 'assigned' || c.adjudicatorId !== input.adjudicatorId) {
      throw new ReviewConsistencyError(
        'invalid_transition',
        `Case "${caseId}" must be assigned to ${input.adjudicatorId} first`,
      );
    }
    if (!(REVIEW_OUTCOMES as readonly string[]).includes(input.outcome)) {
      throw new ReviewConsistencyError(
        'unsupported_outcome',
        `Unsupported outcome "${input.outcome}"`,
      );
    }
    if (!input.rationale.trim() || !input.overrideReason.trim()) {
      throw new ReviewConsistencyError(
        'invalid_input',
        'Adjudication needs a rationale and a confirm/override reason',
      );
    }
    const byOutcome = (o: ReviewOutcome, same: boolean) =>
      c.reviewIds.filter((id) => (this.getOriginal(id).outcome === o) === same);
    c.decision = {
      ...input,
      confirmedReviewIds: byOutcome(input.outcome, true),
      overriddenReviewIds: byOutcome(input.outcome, false),
      decidedAt: this.clock(),
    };
    c.status = 'resolved';
    this.event(c, input.adjudicatorId, 'decided', `${input.outcome}: ${input.overrideReason}`);
    return structuredClone(c);
  }

  close(caseId: string, actorId: string): AdjudicationCase {
    const c = this.get(caseId);
    if (c.status === 'closed')
      throw new ReviewConsistencyError('invalid_transition', `Case "${caseId}" is already closed`);
    if (c.status !== 'resolved')
      throw new ReviewConsistencyError(
        'invalid_transition',
        `Case "${caseId}" has no decision yet`,
      );
    c.status = 'closed';
    this.event(c, actorId, 'closed', 'resolved disagreement closed');
    return structuredClone(c);
  }

  private originalReviewers(c: AdjudicationCase): string[] {
    return uniq(c.reviewIds.map((id) => this.getOriginal(id).reviewerId));
  }

  private get(caseId: string): AdjudicationCase {
    const c = this.cases.get(caseId);
    if (!c) throw new ReviewConsistencyError('not_found', `Unknown case "${caseId}"`);
    return c;
  }

  private event(
    c: AdjudicationCase,
    actorId: string,
    action: AdjudicationCase['events'][number]['action'],
    details: string,
  ): void {
    c.events.push({ sequence: c.events.length, at: this.clock(), actorId, action, details });
  }
}
