import { PolicyRule } from '../transaction-policy-engine/types';
import { serializeDeterministically } from './integrity-verifier';
import { PolicyDiffResult, PolicyRuleChange, PolicyVersionRecord } from './types';

function summarizeRuleChange(before: PolicyRule, after: PolicyRule): string {
  const fields: string[] = [];
  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of Array.from(allKeys).sort()) {
    const beforeVal = (before as unknown as Record<string, unknown>)[key];
    const afterVal = (after as unknown as Record<string, unknown>)[key];
    if (serializeDeterministically(beforeVal) !== serializeDeterministically(afterVal)) {
      fields.push(`${key}: ${JSON.stringify(beforeVal)} -> ${JSON.stringify(afterVal)}`);
    }
  }
  return `Modified rule "${after.id}" (${after.type}): ${fields.join('; ')}`;
}

export function diffPolicyVersions(
  fromVersion: PolicyVersionRecord,
  toVersion: PolicyVersionRecord,
): PolicyDiffResult {
  const beforeRules = new Map(fromVersion.policy.rules.map((r) => [r.id, r]));
  const afterRules = new Map(toVersion.policy.rules.map((r) => [r.id, r]));
  const allIds = Array.from(new Set([...beforeRules.keys(), ...afterRules.keys()])).sort();

  const changes: PolicyRuleChange[] = [];
  const summary: string[] = [];

  const metadataChanged =
    fromVersion.policy.name !== toVersion.policy.name ||
    fromVersion.policy.description !== toVersion.policy.description ||
    serializeDeterministically(fromVersion.policy.metadata ?? {}) !==
      serializeDeterministically(toVersion.policy.metadata ?? {});

  if (metadataChanged) {
    summary.push('Policy metadata changed.');
  }

  for (const id of allIds) {
    const before = beforeRules.get(id);
    const after = afterRules.get(id);

    if (!before && after) {
      const msg = `Added rule "${id}" (${after.type}).`;
      changes.push({ ruleId: id, changeType: 'added', summary: msg, after });
      summary.push(msg);
    } else if (before && !after) {
      const msg = `Removed rule "${id}" (${before.type}).`;
      changes.push({ ruleId: id, changeType: 'removed', summary: msg, before });
      summary.push(msg);
    } else if (
      before &&
      after &&
      serializeDeterministically(before) !== serializeDeterministically(after)
    ) {
      const msg = summarizeRuleChange(before, after);
      changes.push({ ruleId: id, changeType: 'modified', summary: msg, before, after });
      summary.push(msg);
    }
  }

  if (summary.length === 0) {
    summary.push('No differences detected between policy versions.');
  }

  return {
    fromVersionId: fromVersion.versionId,
    toVersionId: toVersion.versionId,
    changes,
    metadataChanged,
    summary,
  };
}
