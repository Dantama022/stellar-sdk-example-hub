export type AuditKind =
  | 'original_state'
  | 'interruption_detected'
  | 'network_reconciliation'
  | 'recovery_decision'
  | 'stage_resumed'
  | 'retry_attempt'
  | 'manual_intervention'
  | 'recovery_outcome';

export interface RecoveryAuditEntry {
  seq: number;
  at: string;
  kind: AuditKind;
  details: Record<string, string | number | boolean | null>;
}

/** Ordered, append-only record of what recovery saw and did. Holds no secrets. */
export class AuditRecorder {
  private readonly log: RecoveryAuditEntry[] = [];
  constructor(private readonly clock: () => string = () => new Date().toISOString()) {}

  record(kind: AuditKind, details: RecoveryAuditEntry['details'] = {}): RecoveryAuditEntry {
    const entry = { seq: this.log.length, at: this.clock(), kind, details: { ...details } };
    this.log.push(entry);
    return { ...entry, details: { ...entry.details } };
  }

  entries(): RecoveryAuditEntry[] {
    return this.log.map((e) => ({ ...e, details: { ...e.details } }));
  }
}
