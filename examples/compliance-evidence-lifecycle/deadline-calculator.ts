import { RetentionPolicy } from './types';

const MS_PER_DAY = 86_400_000;

export function calculateRetentionDeadline(startIso: string, retentionDays: number): string {
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) {
    throw new Error(`Invalid ISO timestamp: ${startIso}`);
  }
  return new Date(startMs + retentionDays * MS_PER_DAY).toISOString();
}

export function isRetentionExpired(expiresAtIso: string, nowIso: string): boolean {
  return Date.parse(nowIso) >= Date.parse(expiresAtIso);
}

export function selectPolicyForCategory(
  category: string,
  policies: readonly RetentionPolicy[]
): RetentionPolicy {
  const matching = policies
    .filter((p) => p.category === category)
    .sort((a, b) => a.priority - b.priority);
  if (matching.length > 0) return matching[0];

  // Safe default retention policy
  return {
    policyId: 'DEFAULT-SAFE-RETENTION',
    version: '1.0.0',
    category,
    retentionDays: 365 * 7,
    archiveAfterDays: 365,
    priority: 999,
  };
}
