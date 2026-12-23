import { TransactionPolicy } from '../transaction-policy-engine/types';
import { PolicyVersionComparisonReport } from '../transaction-policy-regression-testing';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalize(entry));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      result[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  return value;
}

export function canonicalPolicyJson(policy: TransactionPolicy): string {
  return JSON.stringify(canonicalize(policy));
}

export function computePolicyFingerprint(policy: TransactionPolicy): string {
  const crypto = require('crypto');
  return crypto.createHash('sha256').update(canonicalPolicyJson(policy)).digest('hex');
}

export function normalizePolicyForFingerprint(policy: TransactionPolicy): TransactionPolicy {
  const normalized: TransactionPolicy = {
    version: policy.version,
    name: policy.name,
    description: policy.description,
    rules: [...policy.rules].sort((a, b) => a.id.localeCompare(b.id)),
    metadata: policy.metadata
      ? {
          ...policy.metadata,
          schemaVersion: policy.metadata.schemaVersion
            ? policy.metadata.schemaVersion
            : undefined,
        }
      : undefined,
  };
  if (normalized.metadata && Object.keys(normalized.metadata).length === 0) {
    normalized.metadata = undefined;
  }
  return normalized;
}

export function computeNormalizedPolicyFingerprint(
  policy: TransactionPolicy,
): string {
  const normalized = normalizePolicyForFingerprint(policy);
  return computePolicyFingerprint(normalized);
}

export function comparePolicyVersions(
  baseline: TransactionPolicy,
  candidate: TransactionPolicy,
): {
  compatible: boolean;
  differences: Array<{
    type: 'rule_added' | 'rule_removed' | 'rule_changed';
    ruleId: string;
    details: string;
  }>;
  unexpectedDifferences: number;
  acknowledgedDifferences: number;
  report?: PolicyVersionComparisonReport;
} {
  const crypto = require('crypto');

  // Compare using existing regression comparison
  const fingerprintBaseline = computeNormalizedPolicyFingerprint(baseline);
  const fingerprintCandidate = computeNormalizedPolicyFingerprint(candidate);

  if (fingerprintBaseline === fingerprintCandidate) {
    return {
      compatible: true,
      differences: [],
      unexpectedDifferences: 0,
      acknowledgedDifferences: 0,
    };
  }

  // Use the regression comparator
  const { comparePolicyVersions: compare } = require('./types');
  // We'll construct a simple report
  const fixtures: RegressionFixture[] = [];

  // Build a simple version comparison report
  const unknownReport: PolicyVersionComparisonReport = {
    policyId: baseline.name || 'unknown',
    baselineVersion: baseline.version,
    candidateVersion: candidate.version,
    evaluatedAt: new Date().toISOString(),
    deterministic: true,
    transactionsSubmitted: 0,
    differences: [],
    unexpectedDifferences: 1,
    acknowledgedDifferences: 0,
    requiresAcknowledgment: true,
    exitCode: 1,
    summary: {
      totalFixtures: 0,
      changedFixtures: 0,
      unexpectedChanges: 1,
      acknowledgedChanges: 0,
      newlyRejected: 0,
      newlyApproved: 0,
    },
  };

  const differences: Array<{
    type: 'rule_added' | 'rule_removed' | 'rule_changed';
    ruleId: string;
    details: string;
  }> = [];

  // Simple diff: rules present in candidate but not baseline
  const baselineRuleIds = new Set(baseline.rules.map((r) => r.id));
  const candidateRuleIds = new Set(candidate.rules.map((r) => r.id));

  for (const ruleId of candidateRuleIds) {
    if (!baselineRuleIds.has(ruleId)) {
      differences.push({
        type: 'rule_added',
        ruleId,
        details: `Rule "${ruleId}" added in candidate policy`,
      });
    }
  }

  for (const ruleId of baselineRuleIds) {
    if (!candidateRuleIds.has(ruleId)) {
      differences.push({
        type: 'rule_removed',
        ruleId,
        details: `Rule "${ruleId}" removed in candidate policy`,
      });
    } else {
      // Compare the rule definitions
      const baselineRule = baseline.rules.find((r) => r.id === ruleId);
      const candidateRule = candidate.rules.find((r) => r.id === ruleId);
      if (baselineRule && candidateRule && JSON.stringify(baselineRule) !== JSON.stringify(candidateRule)) {
        differences.push({
          type: 'rule_changed',
          ruleId,
          details: `Rule "${ruleId}" definition changed`,
        });
      }
    }
  }

  if (differences.length > 0) {
    return {
      compatible: false,
      differences,
      unexpectedDifferences: differences.length,
      acknowledgedDifferences: 0,
    };
  }

  return {
    compatible: true,
    differences,
    unexpectedDifferences: 0,
    acknowledgedDifferences: 0,
  };
}
