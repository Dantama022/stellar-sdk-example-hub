/**
 * Core quorum session management and response collection.
 */
import { randomUUID } from 'crypto';
import {
  QuorumConfig,
  QuorumSession,
  QuorumStore,
  QuorumDecision,
  ResponseValidationResult,
  WorkerResponseRecord,
  WorkerResponse,
} from './types';

export class QuorumManager {
  constructor(private readonly store: QuorumStore) {}

  /**
   * Create a new quorum session for a workflow action.
   */
  async createSession(
    workflowId: string,
    actionId: string,
    config: QuorumConfig,
    transactionFingerprint?: string
  ): Promise<{ success: boolean; session?: QuorumSession; reason?: string }> {
    // Validate configuration
    const validation = this.validateConfig(config);
    if (!validation.valid) {
      return {
        success: false,
        reason: validation.reason,
      };
    }

    // Check if session already exists for this action
    const existing = await this.store.loadByAction(workflowId, actionId);
    if (existing) {
      return {
        success: false,
        reason: 'Session already exists for this action',
      };
    }

    const now = new Date().toISOString();
    const session: QuorumSession = {
      sessionId: randomUUID(),
      workflowId,
      actionId,
      transactionFingerprint,
      config,
      responses: [],
      createdAt: now,
      expiresAt: config.deadline,
      decision: 'QUORUM_PENDING',
    };

    try {
      await this.store.save(session);
      return {
        success: true,
        session,
      };
    } catch (error) {
      return {
        success: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Validate quorum configuration.
   */
  private validateConfig(config: QuorumConfig): { valid: boolean; reason?: string } {
    if (config.requiredApprovals <= 0) {
      return {
        valid: false,
        reason: 'Required approvals must be positive',
      };
    }

    if (config.minParticipation < 0) {
      return {
        valid: false,
        reason: 'Minimum participation cannot be negative',
      };
    }

    if (config.minParticipation > 0 && config.requiredApprovals > config.minParticipation) {
      return {
        valid: false,
        reason: 'Required approvals cannot exceed minimum participation',
      };
    }

    // Check if deadline is in the future
    const deadline = new Date(config.deadline).getTime();
    if (deadline <= Date.now()) {
      return {
        valid: false,
        reason: 'Deadline must be in the future',
      };
    }

    // Check if configuration is achievable with eligible workers
    if (config.eligibleWorkers && config.eligibleWorkers.length > 0) {
      if (config.requiredApprovals > config.eligibleWorkers.length) {
        return {
          valid: false,
          reason: 'Required approvals exceeds eligible worker count',
        };
      }
    }

    return { valid: true };
  }

  /**
   * Submit a worker response to a quorum session.
   */
  async submitResponse(
    sessionId: string,
    workerId: string,
    response: WorkerResponse,
    reason?: string,
    evidence?: string[]
  ): Promise<ResponseValidationResult> {
    const session = await this.store.load(sessionId);

    if (!session) {
      return {
        valid: false,
        reason: 'session_not_found',
      };
    }

    // Check if session has expired
    if (session.decision !== 'QUORUM_PENDING') {
      return {
        valid: false,
        reason: 'session_expired',
        details: `Session decision is already ${session.decision}`,
      };
    }

    // Check deadline
    const now = Date.now();
    const deadline = new Date(session.expiresAt).getTime();
    if (now > deadline) {
      return {
        valid: false,
        reason: 'deadline_passed',
      };
    }

    // Check for duplicate response
    const existingResponse = session.responses.find((r) => r.workerId === workerId);
    if (existingResponse) {
      // Check if response conflicts
      if (existingResponse.response !== response) {
        return {
          valid: false,
          reason: 'conflicting_response',
          details: `Worker already responded with ${existingResponse.response}`,
        };
      }

      // Duplicate but same response - idempotent
      return {
        valid: true,
      };
    }

    // Create response record
    const responseRecord: WorkerResponseRecord = {
      responseId: randomUUID(),
      workerId,
      actionId: session.actionId,
      response,
      timestamp: new Date(now).toISOString(),
      reason,
      evidence,
    };

    // Add response to session
    await this.store.addResponse(sessionId, responseRecord);

    return {
      valid: true,
    };
  }

  /**
   * Check if a session has expired based on deadline.
   */
  async checkExpiration(sessionId: string): Promise<boolean> {
    const session = await this.store.load(sessionId);
    if (!session) return false;

    const now = Date.now();
    const deadline = new Date(session.expiresAt).getTime();

    return now > deadline;
  }

  /**
   * Mark expired sessions.
   */
  async markExpiredSessions(): Promise<number> {
    const pendingSessions = await this.store.listByDecision('QUORUM_PENDING');
    let markedCount = 0;

    const now = new Date().toISOString();
    for (const session of pendingSessions) {
      if (await this.checkExpiration(session.sessionId)) {
        await this.store.updateDecision(session.sessionId, 'QUORUM_EXPIRED', now);
        markedCount++;
      }
    }

    return markedCount;
  }

  /**
   * Get session status.
   */
  async getSession(sessionId: string): Promise<QuorumSession | null> {
    return this.store.load(sessionId);
  }

  /**
   * Get session by workflow action.
   */
  async getSessionByAction(workflowId: string, actionId: string): Promise<QuorumSession | null> {
    return this.store.loadByAction(workflowId, actionId);
  }
}

/** In-memory quorum store implementation */
export class InMemoryQuorumStore implements QuorumStore {
  private sessions = new Map<string, QuorumSession>();
  private actionIndex = new Map<string, string>(); // actionKey -> sessionId

  async save(session: QuorumSession): Promise<void> {
    this.sessions.set(session.sessionId, { ...session, responses: [...session.responses] });
    const actionKey = this.makeActionKey(session.workflowId, session.actionId);
    this.actionIndex.set(actionKey, session.sessionId);
  }

  async load(sessionId: string): Promise<QuorumSession | null> {
    const session = this.sessions.get(sessionId);
    return session ? { ...session, responses: [...session.responses] } : null;
  }

  async loadByAction(workflowId: string, actionId: string): Promise<QuorumSession | null> {
    const actionKey = this.makeActionKey(workflowId, actionId);
    const sessionId = this.actionIndex.get(actionKey);
    if (!sessionId) return null;
    return this.load(sessionId);
  }

  async addResponse(sessionId: string, response: WorkerResponseRecord): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session ${sessionId} not found`);
    }

    session.responses.push({ ...response });
    this.sessions.set(sessionId, session);
  }

  async updateDecision(sessionId: string, decision: QuorumDecision, decidedAt: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Session ${sessionId} not found`);
    }

    session.decision = decision;
    session.decidedAt = decidedAt;
    this.sessions.set(sessionId, session);
  }

  async listAll(): Promise<QuorumSession[]> {
    return Array.from(this.sessions.values()).map((s) => ({
      ...s,
      responses: [...s.responses],
    }));
  }

  async listByWorkflow(workflowId: string): Promise<QuorumSession[]> {
    return Array.from(this.sessions.values())
      .filter((s) => s.workflowId === workflowId)
      .map((s) => ({ ...s, responses: [...s.responses] }));
  }

  async listByDecision(decision: QuorumDecision): Promise<QuorumSession[]> {
    return Array.from(this.sessions.values())
      .filter((s) => s.decision === decision)
      .map((s) => ({ ...s, responses: [...s.responses] }));
  }

  private makeActionKey(workflowId: string, actionId: string): string {
    return `${workflowId}:${actionId}`;
  }

  clear(): void {
    this.sessions.clear();
    this.actionIndex.clear();
  }
}
