import { isRetentionExpired } from './deadline-calculator';
import {
  EvidenceLifecycleRecord,
  LegalHoldRecord,
  LifecycleAuditEvent,
  LifecycleState,
} from './types';

const ALLOWED_TRANSITIONS: Record<LifecycleState, readonly LifecycleState[]> = {
  ACTIVE: ['RETENTION_PENDING', 'ELIGIBLE_FOR_ARCHIVAL', 'UNDER_LEGAL_HOLD', 'REVIEW_REQUIRED'],
  RETENTION_PENDING: ['ELIGIBLE_FOR_ARCHIVAL', 'UNDER_LEGAL_HOLD', 'EXPIRED'],
  ELIGIBLE_FOR_ARCHIVAL: ['ARCHIVED', 'UNDER_LEGAL_HOLD'],
  ARCHIVED: ['UNDER_LEGAL_HOLD', 'ELIGIBLE_FOR_DISPOSAL', 'EXPIRED'],
  UNDER_LEGAL_HOLD: ['ACTIVE', 'ARCHIVED', 'REVIEW_REQUIRED'],
  ELIGIBLE_FOR_DISPOSAL: ['DISPOSED', 'UNDER_LEGAL_HOLD'],
  DISPOSED: [],
  EXPIRED: ['ELIGIBLE_FOR_DISPOSAL', 'UNDER_LEGAL_HOLD'],
  REVIEW_REQUIRED: ['ACTIVE', 'UNDER_LEGAL_HOLD', 'ELIGIBLE_FOR_DISPOSAL'],
};

export class EvidenceLifecycleEngine {
  private readonly records = new Map<string, EvidenceLifecycleRecord>();
  private readonly holds = new Map<string, LegalHoldRecord>();
  private readonly auditEvents: LifecycleAuditEvent[] = [];

  register(record: EvidenceLifecycleRecord): void {
    this.records.set(record.evidenceId, record);
  }

  get(evidenceId: string): EvidenceLifecycleRecord | undefined {
    return this.records.get(evidenceId);
  }

  listAll(): readonly EvidenceLifecycleRecord[] {
    return Array.from(this.records.values());
  }

  getAuditEvents(): readonly LifecycleAuditEvent[] {
    return this.auditEvents;
  }

  private logAudit(
    evidenceId: string,
    action: string,
    actor: string,
    allowed: boolean,
    reason: string,
    timestamp: string
  ): void {
    this.auditEvents.push({
      eventId: `LC-AUD-${this.auditEvents.length + 1}`,
      evidenceId,
      action,
      actor,
      allowed,
      reason,
      timestamp,
    });
  }

  placeLegalHold(
    evidenceId: string,
    holdId: string,
    reason: string,
    authorizedBy: string,
    timestamp: string
  ): boolean {
    const rec = this.records.get(evidenceId);
    if (!rec) return false;

    this.holds.set(holdId, {
      holdId,
      evidenceId,
      reason,
      authorizedBy,
      active: true,
      createdAt: timestamp,
    });

    this.records.set(evidenceId, {
      ...rec,
      state: 'UNDER_LEGAL_HOLD',
      legalHoldActive: true,
      transitionHistory: [
        ...rec.transitionHistory,
        {
          fromState: rec.state,
          toState: 'UNDER_LEGAL_HOLD',
          timestamp,
          actor: authorizedBy,
          reason: `Legal hold ${holdId}: ${reason}`,
        },
      ],
    });
    this.logAudit(evidenceId, 'PLACE_LEGAL_HOLD', authorizedBy, true, reason, timestamp);
    return true;
  }

  transitionState(
    evidenceId: string,
    toState: LifecycleState,
    actor: string,
    reason: string,
    timestamp: string
  ): { ok: boolean; message: string } {
    const rec = this.records.get(evidenceId);
    if (!rec) {
      return { ok: false, message: `Evidence ${evidenceId} not found.` };
    }

    if (rec.legalHoldActive && (toState === 'DISPOSED' || toState === 'ELIGIBLE_FOR_DISPOSAL')) {
      const msg = `Blocked transition to ${toState}: active legal hold prevents disposal.`;
      this.logAudit(evidenceId, `TRANSITION_${toState}`, actor, false, msg, timestamp);
      return { ok: false, message: msg };
    }

    if (toState === 'DISPOSED') {
      if (rec.unresolvedInvestigation) {
        const msg = 'Blocked disposal: unresolved investigation exists.';
        this.logAudit(evidenceId, 'TRANSITION_DISPOSED', actor, false, msg, timestamp);
        return { ok: false, message: msg };
      }
      if (!isRetentionExpired(rec.retentionExpiresAt, timestamp)) {
        const msg = 'Blocked disposal: retention period has not expired.';
        this.logAudit(evidenceId, 'TRANSITION_DISPOSED', actor, false, msg, timestamp);
        return { ok: false, message: msg };
      }
    }

    const allowed = ALLOWED_TRANSITIONS[rec.state];
    if (!allowed.includes(toState)) {
      const msg = `Invalid transition from ${rec.state} to ${toState}.`;
      this.logAudit(evidenceId, `TRANSITION_${toState}`, actor, false, msg, timestamp);
      return { ok: false, message: msg };
    }

    this.records.set(evidenceId, {
      ...rec,
      state: toState,
      archived: toState === 'ARCHIVED' ? true : rec.archived,
      transitionHistory: [
        ...rec.transitionHistory,
        { fromState: rec.state, toState, timestamp, actor, reason },
      ],
    });
    this.logAudit(evidenceId, `TRANSITION_${toState}`, actor, true, reason, timestamp);
    return { ok: true, message: `Transitioned ${evidenceId} to ${toState}.` };
  }
}
