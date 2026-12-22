import { ReviewDecision } from '../appeals/types';
import { ImplementationError } from './errors';
import { DecisionRevision, DecisionState, ImplementationConfig } from './types';
import { ValidatedOutcome } from './outcome-validator';

export function originalRevision(decision: ReviewDecision): DecisionRevision {
  return {
    revisionId: `${decision.decisionId}:r0`,
    decisionId: decision.decisionId,
    number: 0,
    state: decision.outcome,
    conditions: [...decision.conditions],
    previousRevisionId: null,
    appealId: null,
    reason: decision.reasoning,
    createdAt: decision.completedAt ?? '',
    createdBy: decision.reviewerId,
  };
}

export function latestRevision(revisions: readonly DecisionRevision[]): DecisionRevision {
  return revisions.reduce((a, b) => (b.number > a.number ? b : a));
}

/** Returns `null` when the effective decision does not change. */
export function planRevision(
  current: DecisionRevision,
  validated: ValidatedOutcome,
  config: ImplementationConfig,
  actorId: string,
  now: string,
): DecisionRevision | null {
  const { appeal, outcome } = validated;
  const mapping = config.stateMapping[outcome];
  if (mapping === 'unchanged') return null;
  const impact = appeal.impact!;
  const state: DecisionState =
    mapping === 'pending_revalidation' ? 'pending_revalidation' : impact.effectiveOutcome;
  const conditions =
    outcome === 'returned_for_revalidation' ? current.conditions : impact.effectiveConditions;
  if (state === current.state && conditions.join('\n') === current.conditions.join('\n')) {
    return null;
  }
  if (state !== current.state && !config.permittedTransitions[current.state].includes(state)) {
    throw new ImplementationError(
      'invalid_transition',
      `Decision cannot move from ${current.state} to ${state}.`,
    );
  }
  return {
    revisionId: `${current.decisionId}:r${current.number + 1}`,
    decisionId: current.decisionId,
    number: current.number + 1,
    state,
    conditions: [...conditions],
    previousRevisionId: current.revisionId,
    appealId: appeal.appealId,
    reason: appeal.reconsiderations[appeal.reconsiderations.length - 1].reason,
    createdAt: now,
    createdBy: actorId,
  };
}
