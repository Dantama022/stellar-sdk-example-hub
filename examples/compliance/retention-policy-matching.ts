/**
 * Policy scope matching and validation for retention conflict detection (ISSUE-520).
 *
 * Matching is deterministic: a policy applies to an evidence record when the
 * evidence category, network, and any explicit transaction/account references all
 * fall inside the policy scope. Invalid or incomplete policies are reported
 * rather than silently ignored.
 */
import { EvidenceRecord, RetentionPolicy } from './types';

export interface PolicyValidationIssue {
  policyId: string;
  policyVersion: string;
  field: string;
  problem: string;
}

export interface PolicyMatch {
  policy: RetentionPolicy;
  reasons: string[];
}

function isIsoTimestamp(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

/** Validates structural policy problems before evaluation. */
export function validateRetentionPolicy(
  policy: RetentionPolicy,
): PolicyValidationIssue[] {
  const issues: PolicyValidationIssue[] = [];
  const base = { policyId: policy.policyId, policyVersion: policy.policyVersion };

  if (!policy.policyId || !policy.policyId.trim()) {
    issues.push({ ...base, field: 'policyId', problem: 'missing policy identifier' });
  }
  if (!/^\d+\.\d+\.\d+$/.test(policy.policyVersion ?? '')) {
    issues.push({
      ...base,
      field: 'policyVersion',
      problem: 'invalid semantic version',
    });
  }
  if (!Array.isArray(policy.scope?.evidenceCategories) || policy.scope.evidenceCategories.length === 0) {
    issues.push({
      ...base,
      field: 'scope.evidenceCategories',
      problem: 'policy scope has no evidence categories',
    });
  }
  if (!Number.isFinite(policy.retentionDurationDays) || policy.retentionDurationDays <= 0) {
    issues.push({ ...base, field: 'retentionDurationDays', problem: 'invalid retention duration' });
  }
  if (
    policy.minRetentionDays !== undefined &&
    policy.maxRetentionDays !== undefined &&
    policy.minRetentionDays > policy.maxRetentionDays
  ) {
    issues.push({
      ...base,
      field: 'minRetentionDays',
      problem: 'minimum retention exceeds maximum retention',
    });
  }
  if (!isIsoTimestamp(policy.effectiveFrom)) {
    issues.push({ ...base, field: 'effectiveFrom', problem: 'invalid effective date' });
  }
  if (policy.effectiveTo !== undefined && !isIsoTimestamp(policy.effectiveTo)) {
    issues.push({ ...base, field: 'effectiveTo', problem: 'invalid effective end date' });
  }
  if (policy.effectiveTo !== undefined && Date.parse(policy.effectiveTo) < Date.parse(policy.effectiveFrom)) {
    issues.push({
      ...base,
      field: 'effectiveTo',
      problem: 'effective end date precedes effective start date',
    });
  }

  return issues;
}

/** Detects duplicate policy identifiers and versions within a policy set. */
export function findDuplicatePolicies(policies: RetentionPolicy[]): RetentionPolicy[] {
  const seen = new Set<string>();
  const duplicates: RetentionPolicy[] = [];
  for (const policy of policies) {
    const key = `${policy.policyId}@${policy.policyVersion}`;
    if (seen.has(key)) {
      duplicates.push(policy);
    }
    seen.add(key);
  }
  return duplicates;
}

function referencesTransaction(policy: RetentionPolicy, evidence: EvidenceRecord): boolean {
  const refs = policy.scope.transactionRefs ?? [];
  if (refs.length === 0) {
    return true;
  }
  return evidence.reference.transactionHash !== undefined && refs.includes(evidence.reference.transactionHash);
}

function referencesAccount(policy: RetentionPolicy, evidence: EvidenceRecord): boolean {
  const refs = policy.scope.accountRefs ?? [];
  if (refs.length === 0) {
    return true;
  }
  return evidence.reference.accountRef !== undefined && refs.includes(evidence.reference.accountRef);
}

/**
 * Returns every policy that applies to the evidence record with an explanation
 * of why each policy matched. Policies with validation issues are excluded from
 * matching but surfaced through their validation problems instead.
 */
export function matchPolicies(
  evidence: EvidenceRecord,
  policies: RetentionPolicy[],
): { matches: PolicyMatch[]; invalidPolicies: RetentionPolicy[] } {
  const matches: PolicyMatch[] = [];
  const invalidPolicies: RetentionPolicy[] = [];

  for (const policy of policies) {
    if (validateRetentionPolicy(policy).length > 0) {
      invalidPolicies.push(policy);
      continue;
    }

    const reasons: string[] = [];
    if (policy.scope.evidenceCategories.includes(evidence.category)) {
      reasons.push(`evidence category '${evidence.category}' is in policy scope`);
    }
    const networks = policy.scope.networks ?? [];
    if (networks.length === 0 || networks.includes(evidence.reference.network)) {
      reasons.push(`network '${evidence.reference.network}' matches policy networks`);
    }
    if (!referencesTransaction(policy, evidence) || !referencesAccount(policy, evidence)) {
      continue;
    }
    const collectedAtMs = Date.parse(evidence.collectedAt);
    if (collectedAtMs < Date.parse(policy.effectiveFrom)) {
      continue;
    }
    if (policy.effectiveTo !== undefined && collectedAtMs > Date.parse(policy.effectiveTo)) {
      continue;
    }
    if (policy.status !== 'active') {
      // Only active policies participate in retention evaluation.
      continue;
    }

    if (reasons.length >= 2) {
      matches.push({ policy, reasons });
    }
  }

  return { matches, invalidPolicies };
}
