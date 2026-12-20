import { randomUUID } from 'crypto';
import { ParticipantManager } from './participant-manager';
import {
  ApprovalDecisionType,
  ApprovalRequest,
  ApprovalWorkflowConfig,
  InspectedAuthTransaction,
} from './types';

export class ApprovalWorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalWorkflowError';
  }
}

export class ApprovalManager {
  private readonly participants: ParticipantManager;

  constructor(private readonly config: ApprovalWorkflowConfig) {
    this.participants = new ParticipantManager(config);
  }

  createRequest(
    inspected: InspectedAuthTransaction,
    summary: string,
    now: Date = new Date(),
  ): ApprovalRequest {
    const createdAt = now.toISOString();
    const expiresAt = this.config.expirationSeconds
      ? new Date(now.getTime() + this.config.expirationSeconds * 1000).toISOString()
      : undefined;

    return {
      requestId: randomUUID(),
      transactionHash: inspected.transactionHash,
      envelopeFingerprint: inspected.envelopeFingerprint,
      networkPassphrase: inspected.networkPassphrase,
      networkId: inspected.networkId,
      sourceAccount: inspected.sourceAccount,
      policyVersion: this.config.version,
      summary,
      createdAt,
      ...(expiresAt ? { expiresAt } : {}),
      decisions: [],
    };
  }

  recordDecision(
    request: ApprovalRequest,
    participantId: string,
    decision: ApprovalDecisionType,
    envelopeFingerprint: string,
    options: { comment?: string; decidedAt?: Date } = {},
  ): ApprovalRequest {
    const decidedAt = options.decidedAt ?? new Date();

    if (request.expiresAt && decidedAt.getTime() > Date.parse(request.expiresAt)) {
      throw new ApprovalWorkflowError('Approval request has expired and cannot accept decisions.');
    }

    if (envelopeFingerprint !== request.envelopeFingerprint) {
      throw new ApprovalWorkflowError(
        'Transaction envelope fingerprint does not match the approval request.',
      );
    }

    if (!this.participants.canApprove(participantId)) {
      throw new ApprovalWorkflowError(
        `Participant "${participantId}" is not authorized to record approval decisions.`,
      );
    }

    const existing = request.decisions.filter((d) => d.participantId === participantId);
    const latest = existing[existing.length - 1];
    if (latest && latest.decision === decision) {
      throw new ApprovalWorkflowError(
        `Duplicate "${decision}" decision from participant "${participantId}".`,
      );
    }
    if (latest && latest.decision !== 'withdraw' && decision !== 'withdraw') {
      throw new ApprovalWorkflowError(
        `Conflicting decision from participant "${participantId}": already recorded "${latest.decision}". Withdraw first if allowed.`,
      );
    }

    return {
      ...request,
      decisions: [
        ...request.decisions,
        {
          participantId,
          decision,
          decidedAt: decidedAt.toISOString(),
          envelopeFingerprint,
          ...(options.comment ? { comment: options.comment } : {}),
        },
      ],
    };
  }

  getActiveDecisions(request: ApprovalRequest): Map<string, ApprovalDecisionType> {
    const latestByParticipant = new Map<string, ApprovalDecisionType>();
    for (const d of request.decisions) {
      if (d.decision === 'withdraw') {
        latestByParticipant.delete(d.participantId);
      } else {
        latestByParticipant.set(d.participantId, d.decision);
      }
    }
    return latestByParticipant;
  }
}
