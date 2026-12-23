import { TransactionPolicy } from '../transaction-policy-engine/types';
import { PolicyVersionRecord } from '../transaction-policy-regression-testing/types';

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

export function policyFingerprintMatches(
  baseline: PolicyBaseline,
  observed: ObservedPolicyConfiguration,
): boolean {
  return baseline.fingerprint === observed.fingerprint;
}

export function policyVersionChanged(
  baseline: PolicyBaseline,
  observed: ObservedPolicyConfiguration,
): boolean {
  return baseline.version !== observed.version;
}

export function detectPolicyDrift(
  baseline: PolicyBaseline,
  observed: ObservedPolicyConfiguration,
): {
  driftDetected: boolean;
  driftType?: 'version_change' | 'rule_modification' | 'missing_rule' | 'unexpected_value' | 'incomplete_deployment' | 'unknown_policy';
  severity: DriftSeverity;
  description: string;
} {
  // Check if this is an unknown policy (not in baselines)
  if (!baseline.policyId || baseline.policyId !== observed.policyId) {
    return {
      driftDetected: true,
      driftType: 'unknown_policy',
      severity: 'HIGH',
      description: `Observed policy "${observed.policyId}" has no approved baseline. Baseline ID: "${baseline.baselineId}".`,
    };
  }

  // Check version change
  if (baseline.version !== observed.version) {
    return {
      driftDetected: true,
      driftType: 'version_change',
      severity: 'HIGH',
      description: `Policy version changed from "${baseline.version}" to "${observed.version}".`,
    };
  }

  // Check fingerprint match
  if (!policyFingerprintMatches(baseline, observed)) {
    // Same version but different fingerprint - likely rule modification or config change
    return {
      driftDetected: true,
      driftType: 'rule_modification',
      severity: 'HIGH',
      description: `Policy fingerprint changed. Baseline: "${baseline.fingerprint}", Observed: "${observed.fingerprint}".`,
    };
  }

  // No drift detected
  return {
    driftDetected: false,
    severity: 'INFO',
    description: 'Policy configuration matches approved baseline.',
  };
}

export function classifyDriftSeverity(
  driftType: string,
  hasCriticalRulesChanged: boolean = false,
  affectsAuthorization: boolean = false,
): DriftSeverity {
  const severityMap: Record<string, DriftSeverity> = {
    'version_change': 'CRITICAL',
    'rule_modification': hasCriticalRulesChanged ? 'CRITICAL' : 'HIGH',
    'missing_rule': affectsAuthorization ? 'CRITICAL' : 'HIGH',
    'unexpected_value': 'MEDIUM',
    'incomplete_deployment': 'LOW',
    'unknown_policy': 'CRITICAL',
  };

  return severityMap[driftType] || 'LOW';
}

export function generateBaselineId(policyId: string, version: string, environment: string): string {
  return `${policyId}@${version}@${environment}`;
}

export function generateFindingId(): string {
  return `drift-${String(Math.random().toString(36).substr(2, 9)).padStart(9, '0')}`;
}
