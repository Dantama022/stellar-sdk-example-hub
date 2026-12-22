import { RetentionAuditTrail } from './retention-audit-trail';
import { RetentionPolicyError } from './retention-policy';
import { LegalHold, LegalHoldHistoryEntry, RetentionEvidenceInput } from './types';

export interface CreateLegalHoldInput {
  holdId: string;
  reason: string;
  createdAt: string;
  createdBy: string;
  authorization: LegalHold['authorization'];
  evidenceIds?: string[];
  accountRefs?: string[];
  transactionHashes?: string[];
  activateImmediately?: boolean;
}

export function holdAppliesToEvidence(
  hold: LegalHold,
  evidenceId: string,
  evidence?: RetentionEvidenceInput,
): boolean {
  if (hold.evidenceIds.includes(evidenceId)) {
    return true;
  }
  if (!evidence) {
    return false;
  }
  if (evidence.transactionHash && hold.transactionHashes.some((h) => h.toLowerCase() === evidence.transactionHash?.toLowerCase())) {
    return true;
  }
  if (evidence.accountRefs && evidence.accountRefs.some((account) => hold.accountRefs.includes(account))) {
    return true;
  }
  return false;
}

export class LegalHoldManager {
  private readonly holds = new Map<string, LegalHold>();

  constructor(private readonly auditTrail: RetentionAuditTrail = new RetentionAuditTrail()) {}

  createHold(input: CreateLegalHoldInput): LegalHold {
    if (!input.holdId || !input.reason.trim() || !input.createdBy.trim()) {
      throw new RetentionPolicyError('Legal hold requires holdId, reason, and createdBy');
    }
    if (!input.authorization?.approver?.trim() || !input.authorization.approvalReference.trim()) {
      throw new RetentionPolicyError('Legal hold requires approver and approvalReference metadata');
    }
    if (this.holds.has(input.holdId)) {
      throw new RetentionPolicyError(`Legal hold already exists: ${input.holdId}`);
    }
    const evidenceIds = input.evidenceIds ?? [];
    const accountRefs = input.accountRefs ?? [];
    const transactionHashes = input.transactionHashes ?? [];
    if (evidenceIds.length === 0 && accountRefs.length === 0 && transactionHashes.length === 0) {
      throw new RetentionPolicyError(
        'Legal hold must reference at least one evidence ID, account, or transaction hash',
      );
    }
    if (!Number.isFinite(Date.parse(input.createdAt))) {
      throw new RetentionPolicyError('Legal hold requires a valid createdAt timestamp');
    }

    const createdEntry: LegalHoldHistoryEntry = {
      eventId: `hold-${input.holdId}-1`,
      eventType: 'created',
      timestamp: input.createdAt,
      actorId: input.createdBy,
      reason: input.reason,
      metadata: {
        authorization: { ...input.authorization },
        evidenceIds: [...evidenceIds],
        accountRefs: [...accountRefs],
        transactionHashes: [...transactionHashes],
      },
    };
    const hold: LegalHold = {
      holdId: input.holdId,
      reason: input.reason,
      status: 'draft',
      createdAt: input.createdAt,
      createdBy: input.createdBy,
      authorization: { ...input.authorization },
      evidenceIds: [...evidenceIds],
      accountRefs: [...accountRefs],
      transactionHashes: [...transactionHashes],
      history: [createdEntry],
    };
    this.auditTrail.record({
      timestamp: input.createdAt,
      actorId: input.createdBy,
      kind: 'hold_created',
      holdId: hold.holdId,
      details: `Created legal hold: ${input.reason}`,
    });
    this.holds.set(hold.holdId, hold);

    if (input.activateImmediately) {
      return this.activateHold(hold.holdId, input.createdAt, input.authorization.approver, input.reason);
    }
    return this.getHold(hold.holdId) as LegalHold;
  }

  activateHold(
    holdId: string,
    timestamp: string,
    actorId: string,
    reason: string,
  ): LegalHold {
    const hold = this.holds.get(holdId);
    if (!hold) {
      throw new RetentionPolicyError(`Unknown legal hold: ${holdId}`);
    }
    if (hold.status !== 'draft') {
      throw new RetentionPolicyError(`Cannot activate hold ${holdId} in status ${hold.status}`);
    }
    if (Date.parse(timestamp) < Date.parse(hold.createdAt)) {
      throw new RetentionPolicyError('Hold activation timestamp precedes hold creation');
    }
    hold.status = 'active';
    hold.activatedAt = timestamp;
    hold.history.push({
      eventId: `hold-${holdId}-${hold.history.length + 1}`,
      eventType: 'activated',
      timestamp,
      actorId,
      reason,
    });
    this.auditTrail.record({
      timestamp,
      actorId,
      kind: 'hold_activated',
      holdId,
      details: `Activated legal hold: ${reason}`,
    });
    return JSON.parse(JSON.stringify(hold)) as LegalHold;
  }

  releaseHold(
    holdId: string,
    timestamp: string,
    actorId: string,
    reason: string,
  ): LegalHold {
    const hold = this.holds.get(holdId);
    if (!hold) {
      throw new RetentionPolicyError(`Unknown legal hold: ${holdId}`);
    }
    if (hold.status !== 'active') {
      throw new RetentionPolicyError(`Cannot release hold ${holdId} in status ${hold.status}`);
    }
    if (Date.parse(timestamp) < Date.parse(hold.activatedAt ?? hold.createdAt)) {
      throw new RetentionPolicyError('Hold release timestamp precedes activation');
    }
    hold.status = 'released';
    hold.releasedAt = timestamp;
    hold.releasedBy = actorId;
    hold.releaseReason = reason;
    hold.history.push({
      eventId: `hold-${holdId}-${hold.history.length + 1}`,
      eventType: 'released',
      timestamp,
      actorId,
      reason,
    });
    this.auditTrail.record({
      timestamp,
      actorId,
      kind: 'hold_released',
      holdId,
      details: `Released legal hold: ${reason}`,
    });
    return JSON.parse(JSON.stringify(hold)) as LegalHold;
  }

  getHold(holdId: string): LegalHold | undefined {
    const found = this.holds.get(holdId);
    return found ? (JSON.parse(JSON.stringify(found)) as LegalHold) : undefined;
  }

  listHolds(): LegalHold[] {
    return JSON.parse(JSON.stringify(Array.from(this.holds.values()))) as LegalHold[];
  }

  activeHoldsForEvidence(
    evidenceId: string,
    evidence?: RetentionEvidenceInput,
  ): LegalHold[] {
    return Array.from(this.holds.values())
      .filter((hold) => hold.status === 'active' && holdAppliesToEvidence(hold, evidenceId, evidence))
      .map((hold) => JSON.parse(JSON.stringify(hold)) as LegalHold);
  }
}
