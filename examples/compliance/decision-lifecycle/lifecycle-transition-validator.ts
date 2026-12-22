import { LifecycleEventInput, LifecycleState, TransitionRule } from './types';

const DECIDED: LifecycleState[] = ['approved', 'rejected'];

export const DEFAULT_TRANSITION_RULES: TransitionRule[] = [
  { type: 'decision_created', from: [null], to: ['created'] },
  { type: 'initial_verification', from: ['created'], to: ['verification_complete'] },
  {
    type: 'evidence_review',
    from: ['verification_complete', 'revalidation_required'],
    to: ['evidence_review'],
  },
  { type: 'human_approval', from: ['evidence_review'], to: DECIDED },
  {
    type: 'revalidation',
    from: [...DECIDED, 'outcome_implemented'],
    to: ['revalidation_required'],
  },
  { type: 'appeal_submission', from: DECIDED, to: ['appeal_submitted'] },
  { type: 'appeal_reconsideration', from: ['appeal_submitted'], to: ['appeal_under_review'] },
  { type: 'appeal_reconsideration', from: ['appeal_under_review'], to: ['appeal_resolved'] },
  { type: 'appeal_withdrawal', from: ['appeal_submitted', 'appeal_under_review'], to: DECIDED },
  { type: 'outcome_implementation', from: ['appeal_resolved'], to: ['outcome_implemented'] },
  { type: 'closure', from: [...DECIDED, 'outcome_implemented'], to: ['closed'] },
];

/** Returns why the transition is not permitted, or `null` when it is. */
export function checkTransition(
  event: Pick<
    LifecycleEventInput,
    'type' | 'previousState' | 'resultingState' | 'correctsEventId' | 'metadata'
  >,
  currentState: LifecycleState | null,
  rules: readonly TransitionRule[] = DEFAULT_TRANSITION_RULES,
): string | null {
  if (event.previousState !== currentState) {
    return `Event expects state ${event.previousState} but the state is ${currentState}.`;
  }
  if (event.type === 'correction') {
    if (!event.correctsEventId) return 'A correction must reference the event it corrects.';
    if (currentState === null) return 'There is nothing to correct.';
    return event.metadata?.reason?.trim() ? null : 'A correction requires metadata.reason.';
  }
  if (event.correctsEventId) return 'Only correction events may reference a corrected event.';
  const allowed = rules.some(
    (r) =>
      r.type === event.type && r.from.includes(currentState) && r.to.includes(event.resultingState),
  );
  return allowed ? null : `${event.type} may not move ${currentState} to ${event.resultingState}.`;
}
