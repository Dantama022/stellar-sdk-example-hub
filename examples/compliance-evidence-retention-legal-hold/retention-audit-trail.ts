import { RetentionDecision, RetentionDecisionKind } from './types';

export class RetentionAuditTrail {
  private readonly decisions: RetentionDecision[] = [];

  record(input: {
    timestamp: string;
    actorId: string;
    kind: RetentionDecisionKind;
    details: string;
    evidenceId?: string;
    holdId?: string;
    policyId?: string;
  }): RetentionDecision {
    const decision: RetentionDecision = {
      decisionId: `ret-dec-${String(this.decisions.length + 1).padStart(4, '0')}`,
      ...input,
    };
    this.decisions.push(decision);
    return JSON.parse(JSON.stringify(decision)) as RetentionDecision;
  }

  list(): RetentionDecision[] {
    return JSON.parse(JSON.stringify(this.decisions)) as RetentionDecision[];
  }

  forEvidence(evidenceId: string): RetentionDecision[] {
    return this.decisions
      .filter((d) => d.evidenceId === evidenceId)
      .map((d) => JSON.parse(JSON.stringify(d)) as RetentionDecision);
  }

  forHold(holdId: string): RetentionDecision[] {
    return this.decisions
      .filter((d) => d.holdId === holdId)
      .map((d) => JSON.parse(JSON.stringify(d)) as RetentionDecision);
  }
}
