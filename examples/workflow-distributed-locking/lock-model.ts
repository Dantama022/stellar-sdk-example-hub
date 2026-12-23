/**
 * Factory, cloning, validation, and expiry helpers for workflow LockRecord
 * instances (ISSUE-479).
 */
import {
  LockLease,
  LockOwnershipEventAction,
  LockOwnershipHistoryEntry,
  LockRecord,
  LockStatus,
  LockValidationResult,
} from './types';

const VALID_STATUSES = new Set<LockStatus>([
  'active',
  'released',
  'expired',
  'abandoned',
]);

export function toUtcIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

export function cloneLockRecord(record: LockRecord): LockRecord {
  return {
    ...record,
    ownershipHistory: record.ownershipHistory.map((entry) => ({ ...entry })),
  };
}

export function createHistoryEntry(
  workflowId: string,
  sequence: number,
  action: LockOwnershipEventAction,
  ownerId: string,
  fencingToken: number,
  timestampMs: number,
  detail: string,
): LockOwnershipHistoryEntry {
  return {
    eventId: `lck-evt-${workflowId}-${String(sequence).padStart(4, '0')}`,
    action,
    ownerId,
    fencingToken,
    timestampMs,
    timestampUtc: toUtcIso(timestampMs),
    detail,
  };
}

export function appendHistoryEntry(
  record: LockRecord,
  action: LockOwnershipEventAction,
  ownerId: string,
  fencingToken: number,
  timestampMs: number,
  detail: string,
): LockOwnershipHistoryEntry[] {
  return [
    ...record.ownershipHistory,
    createHistoryEntry(
      record.workflowId,
      record.ownershipHistory.length + 1,
      action,
      ownerId,
      fencingToken,
      timestampMs,
      detail,
    ),
  ];
}

export interface CreateLockRecordInput {
  workflowId: string;
  ownerId: string;
  version: number;
  fencingToken: number;
  nowMs: number;
  leaseDurationMs: number;
  action?: 'acquired' | 'recovered';
  priorHistory?: readonly LockOwnershipHistoryEntry[];
  detail?: string;
}

export function createLockRecord(input: CreateLockRecordInput): LockRecord {
  if (!input.workflowId.trim()) {
    throw new Error('workflowId must be a non-empty string.');
  }
  if (!input.ownerId.trim()) {
    throw new Error('ownerId must be a non-empty string.');
  }
  if (!Number.isSafeInteger(input.version) || input.version < 1) {
    throw new RangeError('version must be a positive safe integer.');
  }
  if (!Number.isSafeInteger(input.fencingToken) || input.fencingToken < 1) {
    throw new RangeError('fencingToken must be a positive safe integer.');
  }
  if (!Number.isFinite(input.leaseDurationMs) || input.leaseDurationMs <= 0) {
    throw new RangeError('leaseDurationMs must be a positive number.');
  }

  const expiresAtMs = input.nowMs + input.leaseDurationMs;
  const action = input.action ?? 'acquired';
  const baseHistory = input.priorHistory
    ? input.priorHistory.map((e) => ({ ...e }))
    : [];
  baseHistory.push(
    createHistoryEntry(
      input.workflowId,
      baseHistory.length + 1,
      action,
      input.ownerId,
      input.fencingToken,
      input.nowMs,
      input.detail ?? `Lock ${action} by "${input.ownerId}" (token=${input.fencingToken}).`,
    ),
  );

  return {
    workflowId: input.workflowId,
    ownerId: input.ownerId,
    status: 'active',
    version: input.version,
    fencingToken: input.fencingToken,
    acquiredAtMs: input.nowMs,
    acquiredAtUtc: toUtcIso(input.nowMs),
    expiresAtMs,
    expiresAtUtc: toUtcIso(expiresAtMs),
    renewalCount: 0,
    lastRenewedAtMs: null,
    lastRenewedAtUtc: null,
    releasedAtMs: null,
    releasedAtUtc: null,
    releaseReason: null,
    ownershipHistory: baseHistory,
  };
}

export function validateLockRecord(record: LockRecord): LockValidationResult {
  const errors: string[] = [];

  if (!record.workflowId?.trim()) {
    errors.push('workflowId must be non-empty.');
  }
  if (!record.ownerId?.trim()) {
    errors.push('ownerId must be non-empty.');
  }
  if (!VALID_STATUSES.has(record.status)) {
    errors.push(`Invalid lock status "${String(record.status)}".`);
  }
  if (!Number.isSafeInteger(record.version) || record.version < 1) {
    errors.push(`Invalid version ${String(record.version)}.`);
  }
  if (!Number.isSafeInteger(record.fencingToken) || record.fencingToken < 1) {
    errors.push(`Invalid fencingToken ${String(record.fencingToken)}.`);
  }
  if (!Number.isFinite(record.acquiredAtMs) || !Number.isFinite(record.expiresAtMs)) {
    errors.push('acquiredAtMs and expiresAtMs must be finite numbers.');
  } else if (record.expiresAtMs <= record.acquiredAtMs) {
    errors.push('expiresAtMs must be strictly greater than acquiredAtMs.');
  }
  if (!Number.isSafeInteger(record.renewalCount) || record.renewalCount < 0) {
    errors.push('renewalCount must be a non-negative integer.');
  }
  if (!Array.isArray(record.ownershipHistory)) {
    errors.push('ownershipHistory must be an array.');
  }

  return { valid: errors.length === 0, errors };
}

export function isLockExpired(record: LockRecord, authoritativeNowMs: number): boolean {
  return (
    record.status === 'expired' ||
    record.status === 'abandoned' ||
    (record.status === 'active' && authoritativeNowMs >= record.expiresAtMs)
  );
}

export function isLockActive(record: LockRecord, authoritativeNowMs: number): boolean {
  return record.status === 'active' && authoritativeNowMs < record.expiresAtMs;
}

export function toLockLease(record: LockRecord): LockLease {
  return {
    workflowId: record.workflowId,
    ownerId: record.ownerId,
    fencingToken: record.fencingToken,
    version: record.version,
    acquiredAtMs: record.acquiredAtMs,
    acquiredAtUtc: record.acquiredAtUtc,
    expiresAtMs: record.expiresAtMs,
    expiresAtUtc: record.expiresAtUtc,
    renewalCount: record.renewalCount,
  };
}