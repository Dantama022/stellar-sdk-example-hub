import { ReplayAuditEntry, ReplayStatus } from './types';

const AUTHORIZED_AUDITORS = new Set(['compliance-auditor-1', 'system-replay-cron']);

export class ReplayAuditLog {
  private readonly entries: ReplayAuditEntry[] = [];

  record(
    replayExecutionId: string,
    decisionId: string,
    initiatedBy: string,
    status: ReplayStatus,
    timestamp: string
  ): ReplayAuditEntry {
    const entry: ReplayAuditEntry = {
      auditId: `AUD-${this.entries.length + 1}`,
      replayExecutionId,
      decisionId,
      initiatedBy,
      authorized: AUTHORIZED_AUDITORS.has(initiatedBy),
      status,
      timestamp,
    };
    this.entries.push(entry);
    return entry;
  }

  getEntries(): readonly ReplayAuditEntry[] {
    return this.entries;
  }
}
