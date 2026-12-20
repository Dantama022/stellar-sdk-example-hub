import { assertValidTransition } from './lifecycle-state-machine';
import { LifecycleState, LifecycleTransitionRecord } from './types';

export class LifecycleAuditRecorder {
  private currentState: LifecycleState = 'draft';
  private readonly history: LifecycleTransitionRecord[] = [];

  constructor(private readonly transactionFingerprint: string) {}

  getState(): LifecycleState {
    return this.currentState;
  }

  getHistory(): LifecycleTransitionRecord[] {
    return [...this.history];
  }

  transition(
    toState: LifecycleState,
    actor: string,
    options: {
      evidenceRef?: string;
      message?: string;
      timestamp?: string;
      transactionFingerprint?: string;
    } = {},
  ): LifecycleTransitionRecord {
    assertValidTransition(this.currentState, toState);
    const record: LifecycleTransitionRecord = {
      fromState: this.currentState,
      toState,
      timestamp: options.timestamp ?? new Date().toISOString(),
      actor,
      transactionFingerprint: options.transactionFingerprint ?? this.transactionFingerprint,
      ...(options.evidenceRef ? { evidenceRef: options.evidenceRef } : {}),
      ...(options.message ? { message: options.message } : {}),
    };

    this.currentState = toState;
    this.history.push(record);
    return record;
  }
}
