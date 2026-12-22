import { createHash } from 'node:crypto';
import {
  AlertHistoryAction,
  AlertHistoryEntry,
  AlertId,
  AlertStatus,
} from './types';

export const HISTORY_GENESIS_HASH = createHash('sha256')
  .update('stellar-alert-history:genesis:v1')
  .digest('hex');

function computeEntryHash(entry: Omit<AlertHistoryEntry, 'hash'>): string {
  const canonical = JSON.stringify({
    sequence: entry.sequence,
    alertId: entry.alertId,
    timestamp: entry.timestamp,
    actorId: entry.actorId,
    action: entry.action,
    fromStatus: entry.fromStatus ?? null,
    toStatus: entry.toStatus ?? null,
    details: entry.details,
    prevHash: entry.prevHash,
  });
  return createHash('sha256').update(`alert-history:v1\n${canonical}`).digest('hex');
}

export interface AppendHistoryInput {
  alertId: AlertId;
  timestamp: string;
  actorId: string;
  action: AlertHistoryAction;
  fromStatus?: AlertStatus;
  toStatus?: AlertStatus;
  details: string;
}

export interface HistoryVerificationResult {
  valid: boolean;
  entriesChecked: number;
  brokenSequence?: number;
  reason?: string;
}

/**
 * Append-only, hash-chained audit log for alert and incident state transitions.
 */
export class AlertHistoryLog {
  private readonly entries: AlertHistoryEntry[] = [];

  append(input: AppendHistoryInput): AlertHistoryEntry {
    const sequence = this.entries.length;
    const prevHash =
      sequence === 0 ? HISTORY_GENESIS_HASH : this.entries[sequence - 1].hash;

    const unsigned: Omit<AlertHistoryEntry, 'hash'> = {
      sequence,
      alertId: input.alertId,
      timestamp: input.timestamp,
      actorId: input.actorId,
      action: input.action,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      details: input.details,
      prevHash,
    };
    const entry: AlertHistoryEntry = {
      ...unsigned,
      hash: computeEntryHash(unsigned),
    };
    this.entries.push(entry);
    return { ...entry };
  }

  getAll(): AlertHistoryEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  getForAlert(alertId: AlertId): AlertHistoryEntry[] {
    return this.entries.filter((e) => e.alertId === alertId).map((e) => ({ ...e }));
  }

  verifyIntegrity(): HistoryVerificationResult {
    let expectedPrev = HISTORY_GENESIS_HASH;
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry.sequence !== i) {
        return {
          valid: false,
          entriesChecked: i + 1,
          brokenSequence: i,
          reason: `Expected sequence ${i}, found ${entry.sequence}`,
        };
      }
      if (entry.prevHash !== expectedPrev) {
        return {
          valid: false,
          entriesChecked: i + 1,
          brokenSequence: i,
          reason: `Broken prevHash link at sequence ${i}`,
        };
      }
      const { hash, ...rest } = entry;
      if (computeEntryHash(rest) !== hash) {
        return {
          valid: false,
          entriesChecked: i + 1,
          brokenSequence: i,
          reason: `Hash mismatch at sequence ${i}`,
        };
      }
      expectedPrev = hash;
    }

    return { valid: true, entriesChecked: this.entries.length };
  }
}
