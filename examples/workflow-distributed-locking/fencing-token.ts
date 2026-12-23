/**
 * Monotonic fencing token sequence and resource-side validation guard.
 *
 * A lease alone cannot stop a paused worker from resuming after lock expiry;
 * the protected resource itself must reject operations carrying outdated
 * fencing tokens (ISSUE-479).
 */
import { toUtcIso } from './lock-model';
import {
  FencedWriteRequest,
  FencedWriteResult,
  ProtectedWorkflowState,
} from './types';

export class FencingTokenSequence {
  private current: number;

  constructor(initialValue = 0) {
    if (!Number.isSafeInteger(initialValue) || initialValue < 0) {
      throw new RangeError('initialValue must be a non-negative safe integer.');
    }
    this.current = initialValue;
  }

  next(): number {
    if (this.current >= Number.MAX_SAFE_INTEGER) {
      throw new RangeError('Fencing token sequence exhausted safe integer range.');
    }
    this.current += 1;
    return this.current;
  }

  peek(): number {
    return this.current;
  }
}

export function isValidFencingToken(token: number): boolean {
  return Number.isSafeInteger(token) && token >= 1;
}

export type ActiveTokenLookup = (
  workflowId: string,
) => { ownerId: string; fencingToken: number; isActive: boolean } | null;

/**
 * Simulated downstream protected resource enforcing fencing-token validation
 * directly on every state mutation (independent of worker-local memory).
 */
export class FencedWorkflowStateStore {
  private readonly states = new Map<string, ProtectedWorkflowState>();
  private readonly highestTokenByWorkflow = new Map<string, number>();
  private readonly staleRejectionsByWorkflow = new Map<string, number>();
  private readonly activeTokenLookup?: ActiveTokenLookup;

  constructor(activeTokenLookup?: ActiveTokenLookup) {
    this.activeTokenLookup = activeTokenLookup;
  }

  applyUpdate(request: FencedWriteRequest): FencedWriteResult {
    const highestAccepted = this.highestTokenByWorkflow.get(request.workflowId) ?? 0;

    if (!isValidFencingToken(request.fencingToken)) {
      this.incrementStaleRejection(request.workflowId);
      return {
        accepted: false,
        reason: 'invalid_fencing_token',
        receivedToken: request.fencingToken,
        highestAcceptedToken: highestAccepted,
        detail: `Fencing token ${String(request.fencingToken)} is not a positive safe integer.`,
      };
    }

    // Core Kleppmann invariant: never accept a token lower than one already accepted.
    if (request.fencingToken < highestAccepted) {
      this.incrementStaleRejection(request.workflowId);
      return {
        accepted: false,
        reason: 'stale_fencing_token',
        receivedToken: request.fencingToken,
        highestAcceptedToken: highestAccepted,
        detail:
          `Rejected stale fencing token ${request.fencingToken} for "${request.workflowId}"; ` +
          `resource has already accepted token ${highestAccepted}.`,
      };
    }

    // Optional strict active-lease verification catches stale workers even before
    // a newer owner has performed its first resource write.
    if (request.requireActiveLeaseCheck && this.activeTokenLookup) {
      const active = this.activeTokenLookup(request.workflowId);
      if (
        !active ||
        !active.isActive ||
        active.ownerId !== request.ownerId ||
        active.fencingToken !== request.fencingToken
      ) {
        this.incrementStaleRejection(request.workflowId);
        return {
          accepted: false,
          reason: 'superseded_by_active_lock',
          receivedToken: request.fencingToken,
          highestAcceptedToken: highestAccepted,
          detail:
            `Rejected token ${request.fencingToken} from "${request.ownerId}" for "${request.workflowId}": ` +
            'lease is no longer active or has been superseded.',
        };
      }
    }

    const existing = this.states.get(request.workflowId);
    const nextState: ProtectedWorkflowState = {
      workflowId: request.workflowId,
      stage: request.stage,
      stateVersion: (existing?.stateVersion ?? 0) + 1,
      lastUpdatedBy: request.ownerId,
      lastFencingToken: request.fencingToken,
      lastOperationId: request.operationId,
      updatedAtUtc: toUtcIso(request.timestampMs),
      payload: { ...(request.payload ?? {}) },
    };

    this.states.set(request.workflowId, nextState);
    if (request.fencingToken > highestAccepted) {
      this.highestTokenByWorkflow.set(request.workflowId, request.fencingToken);
    }

    return {
      accepted: true,
      state: { ...nextState, payload: { ...nextState.payload } },
    };
  }

  getState(workflowId: string): ProtectedWorkflowState | null {
    const state = this.states.get(workflowId);
    return state ? { ...state, payload: { ...state.payload } } : null;
  }

  getHighestToken(workflowId: string): number {
    return this.highestTokenByWorkflow.get(workflowId) ?? 0;
  }

  getRejectedStaleOperations(workflowId?: string): number {
    if (workflowId) {
      return this.staleRejectionsByWorkflow.get(workflowId) ?? 0;
    }
    let total = 0;
    for (const count of this.staleRejectionsByWorkflow.values()) {
      total += count;
    }
    return total;
  }

  listWorkflowIds(): string[] {
    return [
      ...new Set([
        ...this.states.keys(),
        ...this.highestTokenByWorkflow.keys(),
        ...this.staleRejectionsByWorkflow.keys(),
      ]),
    ].sort();
  }

  private incrementStaleRejection(workflowId: string): void {
    this.staleRejectionsByWorkflow.set(
      workflowId,
      (this.staleRejectionsByWorkflow.get(workflowId) ?? 0) + 1,
    );
  }
}