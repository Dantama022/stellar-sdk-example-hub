import { createHash } from 'crypto';
import { TransactionPolicy } from '../transaction-policy-engine/types';
import { IntegrityCheckResult, PolicyVersionRecord } from './types';

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function serializeDeterministically(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function computePolicyHash(policy: TransactionPolicy): string {
  const canonical = serializeDeterministically(policy);
  return createHash('sha256').update(canonical).digest('hex');
}

export function verifyPolicyIntegrity(record: PolicyVersionRecord): IntegrityCheckResult {
  const actualHash = computePolicyHash(record.policy);
  const valid = actualHash === record.contentHash;
  return {
    versionId: record.versionId,
    expectedHash: record.contentHash,
    actualHash,
    valid,
    note: valid
      ? 'SHA-256 content hash matches stored policy. Note: integrity verification alone does not prove authorship or approval.'
      : 'Content hash mismatch detected: stored policy content has been modified.',
  };
}
