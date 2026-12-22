import { createHash } from 'crypto';
import {
  EvidenceActorRole,
  EvidenceClassification,
  EvidenceLifecycleRecord,
  EvidenceOperationResult,
  LegalHoldRecord,
  LifecycleAuditEvent,
  LifecycleState,
  RetentionPolicy,
} from './types';

const DAY_MS = 86_400_000;
interface EvidenceRegistration {
  readonly record: EvidenceLifecycleRecord;
  readonly payload: string;
}

/**
 * In-memory example of application evidence retention. Replace its stores and
 * identity checks with durable, access-controlled services in production.
 */
export class EvidenceLifecycleManager {
  private readonly records = new Map<string, EvidenceLifecycleRecord>();
  private readonly policies = new Map<string, RetentionPolicy>();
  private readonly primaryPayloads = new Map<string, string>();
  private readonly archivePayloads = new Map<string, string>();
  private readonly holds = new Map<string, LegalHoldRecord>();
  private readonly stateBeforeHold = new Map<string, LifecycleState>();
  private readonly auditEvents: LifecycleAuditEvent[] = [];

  constructor(policies: readonly RetentionPolicy[]) {
    for (const policy of policies) {
      if (
        !policy.policyId.trim() ||
        !policy.version.trim() ||
        !policy.category.trim() ||
        !Number.isInteger(policy.retentionDays) ||
        policy.retentionDays < 0 ||
        !Number.isInteger(policy.archiveAfterDays) ||
        policy.archiveAfterDays < 0 ||
        policy.archiveAfterDays > policy.retentionDays
      ) {
        throw new Error(`Invalid retention policy: ${policy.policyId}`);
      }
      if (this.policies.has(policy.policyId)) {
        throw new Error(`Duplicate retention policy: ${policy.policyId}`);
      }
      this.policies.set(policy.policyId, policy);
    }
  }

  register({ record, payload }: EvidenceRegistration): void {
    if (this.records.has(record.evidenceId)) {
      throw new Error(`Evidence ${record.evidenceId} is already registered.`);
    }
    const policy = this.policies.get(record.retentionPolicyId);
    if (
      !policy ||
      policy.version !== record.retentionPolicyVersion ||
      policy.category !== record.category ||
      (policy.classification !== undefined &&
        policy.classification !== record.classification)
    ) {
      throw new Error(`No matching retention policy for evidence ${record.evidenceId}.`);
    }
    if (
      Number.isNaN(Date.parse(record.retentionStartAt)) ||
      Number.isNaN(Date.parse(record.retentionExpiresAt)) ||
      Number.isNaN(Date.parse(record.createdAt))
    ) {
      throw new Error(`Invalid lifecycle timestamp for evidence ${record.evidenceId}.`);
    }
    const integrityHash = this.hash(payload);
    if (record.integrityHash && record.integrityHash !== integrityHash) {
      throw new Error(`Initial integrity hash does not match evidence ${record.evidenceId}.`);
    }
    this.records.set(record.evidenceId, { ...record, integrityHash });
    this.primaryPayloads.set(record.evidenceId, payload);
  }

  get(evidenceId: string): EvidenceLifecycleRecord | undefined {
    const record = this.records.get(evidenceId);
    return record ? { ...record, transitionHistory: [...record.transitionHistory] } : undefined;
  }

  listAll(): readonly EvidenceLifecycleRecord[] {
    return [...this.records.values()].map((record) => ({
      ...record,
      transitionHistory: [...record.transitionHistory],
    }));
  }

  getAuditEvents(): readonly LifecycleAuditEvent[] {
    return this.auditEvents.map((event) => ({ ...event }));
  }

  private hash(payload: string): string {
    return createHash('sha256').update(payload, 'utf8').digest('hex');
  }

  private log(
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

  private update(
    record: EvidenceLifecycleRecord,
    state: LifecycleState,
    actor: string,
    reason: string,
    timestamp: string,
    patch: Partial<EvidenceLifecycleRecord> = {}
  ): EvidenceLifecycleRecord {
    const updated: EvidenceLifecycleRecord = {
      ...record,
      ...patch,
      state,
      transitionHistory: [
        ...record.transitionHistory,
        { fromState: record.state, toState: state, timestamp, actor, reason },
      ],
    };
    this.records.set(record.evidenceId, updated);
    return updated;
  }

  private canManage(role: EvidenceActorRole): boolean {
    return role === 'compliance_officer' || role === 'admin';
  }

  private canRead(role: EvidenceActorRole, classification: EvidenceClassification): boolean {
    if (role === 'admin' || role === 'compliance_officer') return true;
    if (role === 'auditor') return classification !== 'restricted';
    return role === 'viewer' && classification === 'public';
  }

  private validTimestamp(timestamp: string): boolean {
    return !Number.isNaN(Date.parse(timestamp));
  }

  private verify(evidenceId: string, payload: string | undefined): boolean {
    const record = this.records.get(evidenceId);
    return Boolean(record && payload !== undefined && record.integrityHash === this.hash(payload));
  }

  evaluateArchivalEligibility(nowIso: string): readonly string[] {
    if (!this.validTimestamp(nowIso)) throw new Error(`Invalid ISO timestamp: ${nowIso}`);
    const eligible: string[] = [];
    for (const record of this.records.values()) {
      const policy = this.policies.get(record.retentionPolicyId)!;
      const archiveAt = Date.parse(record.retentionStartAt) + policy.archiveAfterDays * DAY_MS;
      if (
        ['ACTIVE', 'RETENTION_PENDING'].includes(record.state) &&
        Date.parse(nowIso) >= archiveAt &&
        Date.parse(nowIso) < Date.parse(record.retentionExpiresAt) &&
        !record.legalHoldActive &&
        !record.unresolvedInvestigation
      ) {
        this.update(
          record,
          'ELIGIBLE_FOR_ARCHIVAL',
          'retention-monitor',
          `Archive threshold reached under ${policy.policyId}@${policy.version}.`,
          nowIso
        );
        this.log(
          record.evidenceId,
          'ARCHIVAL_ELIGIBILITY_CONFIRMED',
          'retention-monitor',
          true,
          'Archive threshold reached; no active preservation hold or investigation.',
          nowIso
        );
        eligible.push(record.evidenceId);
      }
    }
    return eligible;
  }

  archiveEvidence(
    evidenceId: string,
    actor: string,
    role: EvidenceActorRole,
    destination: string,
    timestamp: string
  ): EvidenceOperationResult {
    const record = this.records.get(evidenceId);
    if (!record) return { ok: false, message: `Evidence ${evidenceId} not found.` };
    const deny = (reason: string): EvidenceOperationResult => {
      this.log(evidenceId, 'ARCHIVE_EVIDENCE', actor, false, reason, timestamp);
      return { ok: false, message: reason };
    };
    if (!this.validTimestamp(timestamp)) return deny('Invalid operation timestamp.');
    if (!this.canManage(role)) return deny('Archival requires a compliance officer or admin role.');
    if (!destination.trim()) return deny('An archival destination is required.');
    if (record.state !== 'ELIGIBLE_FOR_ARCHIVAL') {
      return deny('Automated archival eligibility checks have not passed.');
    }
    if (record.legalHoldActive || record.unresolvedInvestigation) {
      return deny('An active preservation hold or investigation blocks archival.');
    }
    const payload = this.primaryPayloads.get(evidenceId);
    if (payload === undefined || !this.verify(evidenceId, payload)) {
      return deny('Integrity verification failed before archival.');
    }
    this.archivePayloads.set(evidenceId, payload);
    if (!this.verify(evidenceId, this.archivePayloads.get(evidenceId))) {
      this.archivePayloads.delete(evidenceId);
      return deny('Integrity verification failed after archival.');
    }
    this.primaryPayloads.delete(evidenceId);
    this.update(
      record,
      'ARCHIVED',
      actor,
      'Integrity verified before and after archival.',
      timestamp,
      { archived: true, archiveDestination: destination }
    );
    this.log(evidenceId, 'ARCHIVE_EVIDENCE', actor, true, destination, timestamp);
    return { ok: true, message: `Evidence archived to ${destination}.` };
  }

  verifyIntegrity(evidenceId: string, actor: string, timestamp: string): EvidenceOperationResult {
    const record = this.records.get(evidenceId);
    if (!record) return { ok: false, message: `Evidence ${evidenceId} not found.` };
    if (!this.validTimestamp(timestamp)) {
      this.log(
        evidenceId,
        'VERIFY_INTEGRITY',
        actor,
        false,
        'Invalid operation timestamp.',
        timestamp
      );
      return { ok: false, message: 'Invalid operation timestamp.' };
    }
    const payload = record.archived
      ? this.archivePayloads.get(evidenceId)
      : this.primaryPayloads.get(evidenceId);
    const ok = this.verify(evidenceId, payload);
    this.log(
      evidenceId,
      'VERIFY_INTEGRITY',
      actor,
      ok,
      ok ? 'SHA-256 integrity verification passed.' : 'SHA-256 integrity verification failed.',
      timestamp
    );
    return {
      ok,
      message: ok ? 'Evidence integrity verified.' : 'Evidence integrity verification failed.',
    };
  }

  retrieveEvidence(
    evidenceId: string,
    actor: string,
    role: EvidenceActorRole,
    timestamp: string
  ): EvidenceOperationResult {
    const record = this.records.get(evidenceId);
    if (!record) return { ok: false, message: `Evidence ${evidenceId} not found.` };
    const classification = record.classification ?? 'internal';
    const permitted = this.canRead(role, classification);
    const payload = record.archived
      ? this.archivePayloads.get(evidenceId)
      : this.primaryPayloads.get(evidenceId);
    const ok = this.validTimestamp(timestamp) && permitted && this.verify(evidenceId, payload);
    const reason = !this.validTimestamp(timestamp)
      ? 'Invalid operation timestamp.'
      : !permitted
        ? `Role ${role} cannot retrieve ${classification} evidence.`
        : ok
          ? 'Evidence retrieved after integrity verification.'
          : 'Evidence integrity verification failed or payload is unavailable.';
    this.log(evidenceId, 'RETRIEVE_EVIDENCE', actor, ok, reason, timestamp);
    return { ok, message: reason, ...(ok && payload !== undefined ? { payload } : {}) };
  }

  restoreEvidence(
    evidenceId: string,
    actor: string,
    role: EvidenceActorRole,
    timestamp: string
  ): EvidenceOperationResult {
    const record = this.records.get(evidenceId);
    if (!record) return { ok: false, message: `Evidence ${evidenceId} not found.` };
    const deny = (reason: string): EvidenceOperationResult => {
      this.log(evidenceId, 'RESTORE_EVIDENCE', actor, false, reason, timestamp);
      return { ok: false, message: reason };
    };
    if (!this.validTimestamp(timestamp)) return deny('Invalid operation timestamp.');
    if (!this.canManage(role)) {
      return deny('Restoration requires a compliance officer or admin role.');
    }
    if (!record.archived) return deny('Evidence is not currently archived.');
    const payload = this.archivePayloads.get(evidenceId);
    if (payload === undefined || !this.verify(evidenceId, payload)) {
      return deny('Integrity verification failed before restoration.');
    }
    this.primaryPayloads.set(evidenceId, payload);
    if (!this.verify(evidenceId, this.primaryPayloads.get(evidenceId))) {
      this.primaryPayloads.delete(evidenceId);
      return deny('Integrity verification failed after restoration.');
    }
    this.archivePayloads.delete(evidenceId);
    const state = record.legalHoldActive ? 'UNDER_LEGAL_HOLD' : 'ACTIVE';
    this.update(
      record,
      state,
      actor,
      'Restored after integrity verification.',
      timestamp,
      { archived: false, archiveDestination: undefined }
    );
    this.log(
      evidenceId,
      'RESTORE_EVIDENCE',
      actor,
      true,
      'Integrity verified before and after restoration.',
      timestamp
    );
    return { ok: true, message: 'Evidence restored and integrity verified.' };
  }

  monitorRetention(nowIso: string): readonly string[] {
    if (!this.validTimestamp(nowIso)) throw new Error(`Invalid ISO timestamp: ${nowIso}`);
    const expired: string[] = [];
    for (const record of this.records.values()) {
      if (
        record.state === 'DISPOSED' ||
        Date.parse(nowIso) < Date.parse(record.retentionExpiresAt)
      ) {
        continue;
      }
      expired.push(record.evidenceId);
      if (record.legalHoldActive) {
        this.log(
          record.evidenceId,
          'RETENTION_EXPIRED_ON_HOLD',
          'retention-monitor',
          false,
          'Retention expired, but a preservation hold prevents disposal.',
          nowIso
        );
      } else if (record.state !== 'EXPIRED' && record.state !== 'ELIGIBLE_FOR_DISPOSAL') {
        this.update(record, 'EXPIRED', 'retention-monitor', 'Retention period expired.', nowIso);
        this.log(
          record.evidenceId,
          'RETENTION_EXPIRED',
          'retention-monitor',
          true,
          'Application evidence is eligible for authorized disposal review.',
          nowIso
        );
      }
    }
    return expired;
  }

  placeLegalHold(
    evidenceId: string,
    holdId: string,
    reason: string,
    actor: string,
    role: EvidenceActorRole,
    timestamp: string
  ): EvidenceOperationResult {
    const record = this.records.get(evidenceId);
    if (!record) return { ok: false, message: `Evidence ${evidenceId} not found.` };
    const deny = (message: string): EvidenceOperationResult => {
      this.log(evidenceId, 'PLACE_LEGAL_HOLD', actor, false, message, timestamp);
      return { ok: false, message };
    };
    if (!this.validTimestamp(timestamp)) return deny('Invalid operation timestamp.');
    if (!this.canManage(role)) {
      return deny('A compliance officer or admin must authorize a preservation hold.');
    }
    if (!holdId.trim() || !reason.trim() || !actor.trim()) {
      return deny('Hold ID, reason, and actor are required.');
    }
    if (this.holds.has(holdId)) return deny(`Hold ${holdId} already exists.`);
    if (!record.legalHoldActive) this.stateBeforeHold.set(evidenceId, record.state);
    const hold: LegalHoldRecord = {
      holdId,
      evidenceId,
      reason,
      authorizedBy: actor,
      active: true,
      createdAt: timestamp,
    };
    this.holds.set(holdId, hold);
    this.update(record, 'UNDER_LEGAL_HOLD', actor, `Legal hold ${holdId}: ${reason}`, timestamp, {
      legalHoldActive: true,
    });
    this.log(evidenceId, 'PLACE_LEGAL_HOLD', actor, true, reason, timestamp);
    return { ok: true, message: `Preservation hold ${holdId} placed.` };
  }

  releaseLegalHold(
    holdId: string,
    actor: string,
    role: EvidenceActorRole,
    timestamp: string
  ): EvidenceOperationResult {
    const hold = this.holds.get(holdId);
    if (!hold) return { ok: false, message: `Hold ${holdId} not found.` };
    const record = this.records.get(hold.evidenceId);
    if (!record) {
      return { ok: false, message: `Evidence ${hold.evidenceId} not found.` };
    }
    const deny = (message: string): EvidenceOperationResult => {
      this.log(hold.evidenceId, 'RELEASE_LEGAL_HOLD', actor, false, message, timestamp);
      return { ok: false, message };
    };
    if (!this.validTimestamp(timestamp)) return deny('Invalid operation timestamp.');
    if (!this.canManage(role)) {
      return deny('A compliance officer or admin must authorize hold release.');
    }
    if (!hold.active) return deny(`Hold ${holdId} has already been released.`);
    this.holds.set(holdId, { ...hold, active: false, releasedAt: timestamp });
    const anotherActiveHold = [...this.holds.values()].some(
      (candidate) => candidate.evidenceId === hold.evidenceId && candidate.active
    );
    if (!anotherActiveHold) {
      const priorState = this.stateBeforeHold.get(hold.evidenceId) ?? 'ACTIVE';
      const expired = Date.parse(timestamp) >= Date.parse(record.retentionExpiresAt);
      const stateAtRelease = record.archived
        ? priorState
        : priorState === 'ARCHIVED'
          ? 'ACTIVE'
          : priorState;
      const nextState = expired ? 'EXPIRED' : stateAtRelease;
      this.update(
        record,
        nextState,
        actor,
        `Legal hold ${holdId} released.`,
        timestamp,
        { legalHoldActive: false }
      );
      this.stateBeforeHold.delete(hold.evidenceId);
    }
    this.log(
      hold.evidenceId,
      'RELEASE_LEGAL_HOLD',
      actor,
      true,
      `Hold ${holdId} released.`,
      timestamp
    );
    return { ok: true, message: `Preservation hold ${holdId} released.` };
  }

  disposeEvidence(
    evidenceId: string,
    actor: string,
    role: EvidenceActorRole,
    timestamp: string
  ): EvidenceOperationResult {
    const record = this.records.get(evidenceId);
    if (!record) return { ok: false, message: `Evidence ${evidenceId} not found.` };
    const deny = (reason: string): EvidenceOperationResult => {
      this.log(evidenceId, 'DISPOSE_EVIDENCE', actor, false, reason, timestamp);
      return { ok: false, message: reason };
    };
    if (!this.validTimestamp(timestamp)) return deny('Invalid operation timestamp.');
    if (!this.canManage(role)) return deny('Disposal requires a compliance officer or admin role.');
    if (record.legalHoldActive) return deny('Active preservation hold prevents disposal.');
    if (record.unresolvedInvestigation) return deny('Unresolved investigation prevents disposal.');
    if (Date.parse(timestamp) < Date.parse(record.retentionExpiresAt)) {
      return deny('Retention period has not expired.');
    }
    if (!['EXPIRED', 'ELIGIBLE_FOR_DISPOSAL'].includes(record.state)) {
      return deny('Evidence must pass retention expiration monitoring before disposal.');
    }
    this.primaryPayloads.delete(evidenceId);
    this.archivePayloads.delete(evidenceId);
    let current = record;
    if (current.state === 'EXPIRED') {
      current = this.update(
        current,
        'ELIGIBLE_FOR_DISPOSAL',
        actor,
        'Authorized disposal approved after expiration.',
        timestamp
      );
    }
    this.update(current, 'DISPOSED', actor, 'Application evidence disposed.', timestamp, {
      archived: false,
      archiveDestination: undefined,
    });
    this.log(
      evidenceId,
      'DISPOSE_EVIDENCE',
      actor,
      true,
      'Application evidence disposed; historical Stellar ledger data is unaffected.',
      timestamp
    );
    return {
      ok: true,
      message: 'Application evidence disposed; historical Stellar ledger data is unaffected.',
    };
  }
}
