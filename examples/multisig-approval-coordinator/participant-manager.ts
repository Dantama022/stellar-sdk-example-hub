import { ApprovalWorkflowConfig, ParticipantDecision, WorkflowParticipant } from './types';

export class ParticipantManager {
  private readonly byId: Map<string, WorkflowParticipant>;

  constructor(config: ApprovalWorkflowConfig) {
    this.byId = new Map(config.participants.map((p) => [p.id, p]));
  }

  getParticipant(participantId: string): WorkflowParticipant | null {
    return this.byId.get(participantId) ?? null;
  }

  canApprove(participantId: string): boolean {
    const participant = this.byId.get(participantId);
    return Boolean(participant?.canApprove);
  }

  listEligibleApprovers(): WorkflowParticipant[] {
    return Array.from(this.byId.values()).filter((p) => p.canApprove);
  }

  getPendingApprovers(decisions: ParticipantDecision[]): string[] {
    const decided = new Set(
      decisions.filter((d) => d.decision !== 'withdraw').map((d) => d.participantId),
    );
    return this.listEligibleApprovers()
      .map((p) => p.id)
      .filter((id) => !decided.has(id));
  }
}
