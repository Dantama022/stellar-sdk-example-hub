/**
 * Quorum evaluation logic.
 * Determines whether approval thresholds have been met.
 */
import {
  QuorumSession,
  QuorumEvaluationResult,
  QuorumDecision,
  WorkerResponse,
  QuorumStore,
} from './types';

export class QuorumEvaluator {
  constructor(private readonly store: QuorumStore) {}

  /**
   * Evaluate a quorum session to determine if decision thresholds are met.
   */
  async evaluate(sessionId: string): Promise<QuorumEvaluationResult> {
    const session = await this.store.load(sessionId);

    if (!session) {
      throw new Error(`Session ${sessionId} not found`);
    }

    return this.evaluateSession(session);
  }

  /**
   * Evaluate a session object directly.
   */
  evaluateSession(session: QuorumSession): QuorumEvaluationResult {
    const { responses, config } = session;

    // Count responses by type
    const counts = this.countResponses(responses.map((r) => r.response));

    const totalResponses = responses.length;
    const participation = counts.approvals + counts.rejections; // Excludes abstentions and timeouts

    // Check if approval threshold is met
    const thresholdMet = counts.approvals >= config.requiredApprovals;

    // Check if minimum participation is met
    const participationMet = participation >= config.minParticipation;

    // Check rejection policy
    const rejectionBlocks = this.evaluateRejectionPolicy(counts, config);

    // Determine decision
    let decision: QuorumDecision;
    let explanation: string;

    if (session.decision !== 'QUORUM_PENDING') {
      // Session already decided
      decision = session.decision;
      explanation = `Session already decided: ${decision}`;
    } else if (rejectionBlocks) {
      decision = 'QUORUM_REJECTED';
      explanation = this.explainRejection(counts, config);
    } else if (thresholdMet && participationMet) {
      decision = 'QUORUM_REACHED';
      explanation = `Quorum reached with ${counts.approvals} approvals (required: ${config.requiredApprovals})`;
    } else {
      decision = 'QUORUM_PENDING';
      explanation = this.explainPending(counts, config, thresholdMet, participationMet);
    }

    // Find missing workers
    const respondedWorkers = new Set(responses.map((r) => r.workerId));
    const eligibleWorkers = config.eligibleWorkers || [];
    const missingWorkers = eligibleWorkers.filter((w) => !respondedWorkers.has(w));

    return {
      sessionId: session.sessionId,
      decision,
      totalResponses,
      approvals: counts.approvals,
      rejections: counts.rejections,
      abstentions: counts.abstentions,
      timeouts: counts.timeouts,
      invalid: counts.invalid,
      thresholdMet,
      participationMet,
      rejectionBlocks,
      explanation,
      missingWorkers,
    };
  }

  /**
   * Count responses by type.
   */
  private countResponses(responses: WorkerResponse[]): {
    approvals: number;
    rejections: number;
    abstentions: number;
    timeouts: number;
    invalid: number;
  } {
    return responses.reduce(
      (acc, response) => {
        switch (response) {
          case 'APPROVED':
            acc.approvals++;
            break;
          case 'REJECTED':
            acc.rejections++;
            break;
          case 'ABSTAINED':
            acc.abstentions++;
            break;
          case 'TIMED_OUT':
            acc.timeouts++;
            break;
          case 'INVALID':
            acc.invalid++;
            break;
        }
        return acc;
      },
      { approvals: 0, rejections: 0, abstentions: 0, timeouts: 0, invalid: 0 }
    );
  }

  /**
   * Evaluate rejection policy to determine if rejections block quorum.
   */
  private evaluateRejectionPolicy(
    counts: ReturnType<typeof this.countResponses>,
    config: QuorumSession['config']
  ): boolean {
    const { rejectionPolicy, rejectionThreshold } = config;

    switch (rejectionPolicy) {
      case 'any_rejection_fails':
        return counts.rejections > 0;

      case 'majority_rejection_fails': {
        const totalVotes = counts.approvals + counts.rejections;
        return totalVotes > 0 && counts.rejections > totalVotes / 2;
      }

      case 'threshold_rejection_fails':
        return rejectionThreshold !== undefined && counts.rejections >= rejectionThreshold;

      default:
        return false;
    }
  }

  /**
   * Explain why quorum was rejected.
   */
  private explainRejection(
    counts: ReturnType<typeof this.countResponses>,
    config: QuorumSession['config']
  ): string {
    switch (config.rejectionPolicy) {
      case 'any_rejection_fails':
        return `Quorum rejected: ${counts.rejections} rejection(s) received (policy: any rejection blocks)`;

      case 'majority_rejection_fails':
        return `Quorum rejected: ${counts.rejections} rejections exceed ${counts.approvals} approvals (policy: majority rejection blocks)`;

      case 'threshold_rejection_fails':
        return `Quorum rejected: ${counts.rejections} rejections reached threshold of ${config.rejectionThreshold} (policy: threshold rejection blocks)`;

      default:
        return 'Quorum rejected';
    }
  }

  /**
   * Explain why quorum is still pending.
   */
  private explainPending(
    counts: ReturnType<typeof this.countResponses>,
    config: QuorumSession['config'],
    thresholdMet: boolean,
    participationMet: boolean
  ): string {
    const reasons: string[] = [];

    if (!thresholdMet) {
      const needed = config.requiredApprovals - counts.approvals;
      reasons.push(`${needed} more approval(s) needed (${counts.approvals}/${config.requiredApprovals})`);
    }

    if (!participationMet) {
      const participation = counts.approvals + counts.rejections;
      const needed = config.minParticipation - participation;
      reasons.push(`${needed} more participant(s) needed (${participation}/${config.minParticipation})`);
    }

    if (reasons.length === 0) {
      return 'Quorum pending';
    }

    return `Quorum pending: ${reasons.join(', ')}`;
  }

  /**
   * Update session decision based on evaluation.
   */
  async updateSessionDecision(sessionId: string): Promise<QuorumEvaluationResult> {
    const result = await this.evaluate(sessionId);

    if (result.decision !== 'QUORUM_PENDING') {
      await this.store.updateDecision(sessionId, result.decision, new Date().toISOString());
    }

    return result;
  }
}
