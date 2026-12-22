import { LifecycleState } from './types';

export const PERMITTED_TRANSITIONS: Record<LifecycleState, LifecycleState[]> = {
  draft: ['preflight_pending', 'expired'],
  preflight_pending: ['preflight_passed', 'preflight_failed', 'expired', 'unknown'],
  preflight_passed: ['simulation_pending', 'awaiting_approval', 'awaiting_signatures', 'expired'],
  preflight_failed: ['draft', 'expired'],
  simulation_pending: ['simulation_passed', 'simulation_failed', 'expired', 'unknown'],
  simulation_passed: ['awaiting_approval', 'awaiting_signatures', 'expired'],
  simulation_failed: ['draft', 'expired'],
  awaiting_approval: ['awaiting_signatures', 'ready_for_submission', 'approval_rejected', 'expired'],
  approval_rejected: [],
  awaiting_signatures: ['ready_for_submission', 'expired'],
  ready_for_submission: ['submitted', 'expired'],
  submitted: ['confirmed', 'failed', 'unknown'],
  confirmed: [],
  failed: [],
  expired: [],
  unknown: ['submitted', 'confirmed', 'failed', 'expired'],
};

export class InvalidLifecycleTransitionError extends Error {
  constructor(fromState: LifecycleState, toState: LifecycleState) {
    super(`Invalid lifecycle transition from "${fromState}" to "${toState}".`);
    this.name = 'InvalidLifecycleTransitionError';
  }
}

export function canTransition(fromState: LifecycleState, toState: LifecycleState): boolean {
  return PERMITTED_TRANSITIONS[fromState].includes(toState);
}

export function assertValidTransition(fromState: LifecycleState, toState: LifecycleState): void {
  if (!canTransition(fromState, toState)) {
    throw new InvalidLifecycleTransitionError(fromState, toState);
  }
}
