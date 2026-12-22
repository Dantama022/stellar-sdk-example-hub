/** Synthetic complete, incomplete and corrupted histories. */
import { LifecycleEventStore } from './lifecycle-event-store';
import { LifecycleEventInput, LifecycleEventType, LifecycleState } from './types';

type Step = [LifecycleEventType, LifecycleState];

export const COMPLETE_PATH: Step[] = [
  ['decision_created', 'created'],
  ['initial_verification', 'verification_complete'],
  ['evidence_review', 'evidence_review'],
  ['human_approval', 'rejected'],
  ['appeal_submission', 'appeal_submitted'],
  ['appeal_reconsideration', 'appeal_under_review'],
  ['appeal_reconsideration', 'appeal_resolved'],
  ['outcome_implementation', 'outcome_implemented'],
  ['closure', 'closed'],
];

export function makeEvents(
  decisionId: string,
  path: Step[] = COMPLETE_PATH,
): LifecycleEventInput[] {
  return path.map(([type, resultingState], i) => ({
    eventId: `${decisionId}-e${i + 1}`,
    decisionId,
    type,
    previousState: i === 0 ? null : path[i - 1][1],
    resultingState,
    timestamp: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    actorId: type === 'human_approval' ? 'reviewer-1' : 'system',
    references: {
      workflowId: `wf-${decisionId}`,
      ...(type.startsWith('appeal') || type === 'outcome_implementation'
        ? { appealId: `apl-${decisionId}` }
        : {}),
      ...(type === 'evidence_review'
        ? { evidence: [{ evidenceId: 'ev-1', revisionId: '1' }] }
        : {}),
    },
  }));
}

export function record(store: LifecycleEventStore, inputs: LifecycleEventInput[]): void {
  for (const input of inputs) {
    const result = store.append(input);
    if (!result.accepted) throw new Error(result.rejection.reason);
  }
}

export function storeWith(decisionId: string, path: Step[] = COMPLETE_PATH): LifecycleEventStore {
  const store = new LifecycleEventStore();
  record(store, makeEvents(decisionId, path));
  return store;
}
