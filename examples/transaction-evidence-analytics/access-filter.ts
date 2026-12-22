import { validateReportingPeriod } from './analytics-model';
import {
  AccessContext,
  AccessRole,
  EvidenceRecord,
  FilteredEvidenceResult,
  ReportingFilter,
  SensitivityLevel,
} from './types';

const SENSITIVITY_RANK: Record<SensitivityLevel, number> = {
  public: 0,
  internal: 1,
  restricted: 2,
  confidential: 3,
};

const ROLE_MAX_SENSITIVITY: Record<AccessRole, SensitivityLevel> = {
  viewer: 'public',
  auditor: 'internal',
  compliance_officer: 'restricted',
  admin: 'confidential',
};

const SENSITIVE_KEY_PATTERN =
  /(secret|seed|private|password|passwd|token|credential|apikey|api_key|mnemonic|signature|envelope|xdr|ssn|email|phone|address|signer)/i;
const STELLAR_SECRET_SEED_PATTERN = /\bS[A-Z2-7]{55}\b/;
export const REDACTED_VALUE = '[REDACTED]';

export function redactRecordForReporting(record: EvidenceRecord): EvidenceRecord {
  const sanitizedMetadata: Record<string, string | number | boolean | null> = {};
  if (record.metadata) {
    for (const [key, value] of Object.entries(record.metadata)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitizedMetadata[key] = REDACTED_VALUE;
      } else if (typeof value === 'string' && STELLAR_SECRET_SEED_PATTERN.test(value)) {
        sanitizedMetadata[key] = REDACTED_VALUE;
      } else {
        sanitizedMetadata[key] = value;
      }
    }
  }

  // Strip `sensitiveDetails` completely so confidential payloads never enter analytics.
  const { sensitiveDetails: _omitted, ...safeRest } = record;
  void _omitted;
  return {
    ...safeRest,
    metadata: Object.keys(sanitizedMetadata).length > 0 ? sanitizedMetadata : undefined,
  };
}

export function getEffectiveMaxSensitivity(access: AccessContext): SensitivityLevel {
  const roleMax = ROLE_MAX_SENSITIVITY[access.role];
  if (!access.maxSensitivity) {
    return roleMax;
  }
  return SENSITIVITY_RANK[access.maxSensitivity] < SENSITIVITY_RANK[roleMax]
    ? access.maxSensitivity
    : roleMax;
}

export function isRecordAuthorized(record: EvidenceRecord, access: AccessContext): boolean {
  const maxAllowed = getEffectiveMaxSensitivity(access);
  if (SENSITIVITY_RANK[record.sensitivity] > SENSITIVITY_RANK[maxAllowed]) {
    return false;
  }
  if (
    access.allowedEnvironments &&
    access.allowedEnvironments.length > 0 &&
    !access.allowedEnvironments.includes(record.environment)
  ) {
    return false;
  }
  if (
    access.allowedPolicies &&
    access.allowedPolicies.length > 0 &&
    !access.allowedPolicies.includes(record.policyId)
  ) {
    return false;
  }
  return true;
}

/**
 * Applies reporting filters and ISSUE-498-aligned access controls.
 * Prevents restricted evidence from leaking into detailed breakdowns and
 * strips confidential payloads before aggregation.
 */
export function filterEvidenceForReporting(
  records: EvidenceRecord[],
  filter: ReportingFilter,
  access: AccessContext,
): FilteredEvidenceResult {
  if (filter.period) {
    validateReportingPeriod(filter.period);
  }

  const warnings: string[] = [];
  let excludedByFilterCount = 0;
  let excludedByAccessCount = 0;
  const authorizedRecords: EvidenceRecord[] = [];

  for (const record of records) {
    if (filter.period) {
      if (record.timestamp < filter.period.start || record.timestamp >= filter.period.end) {
        excludedByFilterCount += 1;
        continue;
      }
    }
    if (filter.policyId && record.policyId !== filter.policyId) {
      excludedByFilterCount += 1;
      continue;
    }
    if (filter.policyVersion && record.policyVersion !== filter.policyVersion) {
      excludedByFilterCount += 1;
      continue;
    }
    if (filter.environment && record.environment !== filter.environment) {
      excludedByFilterCount += 1;
      continue;
    }
    if (filter.workflowType && record.workflowType !== filter.workflowType) {
      excludedByFilterCount += 1;
      continue;
    }
    if (filter.evidenceCategory && record.category !== filter.evidenceCategory) {
      excludedByFilterCount += 1;
      continue;
    }

    if (!isRecordAuthorized(record, access)) {
      excludedByAccessCount += 1;
      continue;
    }

    authorizedRecords.push(redactRecordForReporting(record));
  }

  let restrictedBreakdownSuppressed = excludedByAccessCount > 0;
  const minGroupSize = filter.minGroupSizeForBreakdown ?? 1;

  if (minGroupSize > 1) {
    // Suppress small breakdown cells that could allow inferring restricted records.
    const countsByWorkflowType = new Map<string, number>();
    for (const r of authorizedRecords) {
      countsByWorkflowType.set(r.workflowType, (countsByWorkflowType.get(r.workflowType) ?? 0) + 1);
    }
    const suppressedTypes = new Set<string>();
    for (const [wfType, count] of countsByWorkflowType.entries()) {
      if (count < minGroupSize) {
        suppressedTypes.add(wfType);
      }
    }
    if (suppressedTypes.size > 0) {
      restrictedBreakdownSuppressed = true;
      warnings.push(
        `Suppressed ${suppressedTypes.size} workflow breakdown group(s) with fewer than ${minGroupSize} records to prevent inference.`,
      );
      const remaining = authorizedRecords.filter((r) => !suppressedTypes.has(r.workflowType));
      return {
        authorizedRecords: remaining,
        excludedByFilterCount,
        excludedByAccessCount: excludedByAccessCount + (authorizedRecords.length - remaining.length),
        restrictedBreakdownSuppressed,
        warnings,
      };
    }
  }

  if (excludedByAccessCount > 0) {
    warnings.push(
      `${excludedByAccessCount} evidence record(s) excluded by access policy for role "${access.role}".`,
    );
  }

  return {
    authorizedRecords,
    excludedByFilterCount,
    excludedByAccessCount,
    restrictedBreakdownSuppressed,
    warnings,
  };
}
