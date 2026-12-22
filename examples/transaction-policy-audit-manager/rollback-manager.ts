import { randomUUID } from 'crypto';
import { PolicyStoreAdapter } from './policy-store';
import { RollbackEvent } from './types';

export interface RollbackOptions {
  confirmed: boolean;
  reason?: string;
  rolledBackAt?: string;
}

export class RollbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RollbackError';
  }
}

export class PolicyRollbackManager {
  constructor(private readonly store: PolicyStoreAdapter) {}

  rollbackTo(targetVersionId: string, options: RollbackOptions): RollbackEvent {
    if (!options.confirmed) {
      throw new RollbackError(
        'Explicit confirmation (confirmed: true) is required before changing the active policy version.',
      );
    }

    const state = this.store.load();
    if (!state.versions[targetVersionId]) {
      throw new RollbackError(
        `Cannot rollback: target policy version "${targetVersionId}" does not exist.`,
      );
    }

    const event: RollbackEvent = {
      eventId: randomUUID(),
      fromVersionId: state.activeVersionId,
      toVersionId: targetVersionId,
      rolledBackAt: options.rolledBackAt ?? new Date().toISOString(),
      ...(options.reason ? { reason: options.reason } : {}),
      confirmed: true,
    };

    // Preserve all newer and older versions; only update the active reference.
    state.activeVersionId = targetVersionId;
    state.rollbacks.push(event);
    this.store.save(state);
    return event;
  }

  listRollbacks(): RollbackEvent[] {
    return this.store.load().rollbacks;
  }
}
