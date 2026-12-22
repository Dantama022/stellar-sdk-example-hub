import { validateEvidenceRecord } from './analytics-model';
import {
  AggregatedBucket,
  AggregationDimension,
  DeduplicationResult,
  EvidenceAggregationResult,
  EvidenceRecord,
  IntegrityStatusBreakdown,
  TimeInterval,
} from './types';

export const ALL_AGGREGATION_DIMENSIONS: readonly AggregationDimension[] = [
  'policy_version',
  'workflow_type',
  'evaluation_decision',
  'evidence_category',
  'environment',
  'time_period',
] as const;

/**
 * Deduplicates evidence records by `evidenceId` so duplicate records never
 * inflate workflow counts, rates, or integrity statistics.
 */
export function deduplicateEvidence(records: EvidenceRecord[]): DeduplicationResult {
  const seen = new Set<string>();
  const unique: EvidenceRecord[] = [];
  const duplicateIds: string[] = [];

  for (const record of records) {
    validateEvidenceRecord(record);
    if (seen.has(record.evidenceId)) {
      duplicateIds.push(record.evidenceId);
      continue;
    }
    seen.add(record.evidenceId);
    unique.push(record);
  }

  return {
    unique,
    duplicateIds,
    duplicateCount: duplicateIds.length,
  };
}

export function formatUtcTimeBucket(timestamp: string, interval: TimeInterval): string {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');

  if (interval === 'daily') {
    return `${year}-${month}-${day}`;
  }
  if (interval === 'monthly') {
    return `${year}-${month}`;
  }

  // ISO-8601 UTC week number
  const utcDate = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((utcDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utcDate.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

function getDimensionKey(
  record: EvidenceRecord,
  dimension: AggregationDimension,
  interval: TimeInterval,
): string {
  switch (dimension) {
    case 'policy_version':
      return `${record.policyId}@${record.policyVersion}`;
    case 'workflow_type':
      return record.workflowType;
    case 'evaluation_decision':
      return record.evaluationOutcome ?? 'unrecorded';
    case 'evidence_category':
      return record.category;
    case 'environment':
      return record.environment;
    case 'time_period':
      return formatUtcTimeBucket(record.timestamp, interval);
  }
}

function roundPct(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Number(((numerator / denominator) * 100).toFixed(2));
}

function buildBucket(
  dimension: AggregationDimension,
  key: string,
  records: EvidenceRecord[],
): AggregatedBucket {
  const workflowIds = new Set<string>();
  const evidenceIds: string[] = [];
  const evaluationCounts = {
    approved: 0,
    rejected: 0,
    manualReview: 0,
    indeterminate: 0,
    unrecorded: 0,
  };
  const integrityBreakdown: IntegrityStatusBreakdown = {
    valid: 0,
    invalid: 0,
    incomplete: 0,
    unverifiable: 0,
    missingVerification: 0,
  };

  let completenessSum = 0;
  let missingEvidenceCount = 0;

  for (const record of records) {
    workflowIds.add(record.workflowId);
    evidenceIds.push(record.evidenceId);
    completenessSum += record.completenessScore;
    if (
      record.completenessScore < 1 ||
      (record.missingCategories && record.missingCategories.length > 0) ||
      record.integrityStatus === 'incomplete'
    ) {
      missingEvidenceCount += 1;
    }

    switch (record.evaluationOutcome) {
      case 'approved':
        evaluationCounts.approved += 1;
        break;
      case 'rejected':
        evaluationCounts.rejected += 1;
        break;
      case 'manual_review':
        evaluationCounts.manualReview += 1;
        break;
      case 'indeterminate':
        evaluationCounts.indeterminate += 1;
        break;
      default:
        evaluationCounts.unrecorded += 1;
        break;
    }

    switch (record.integrityStatus) {
      case 'valid':
        integrityBreakdown.valid += 1;
        break;
      case 'invalid':
        integrityBreakdown.invalid += 1;
        break;
      case 'incomplete':
        integrityBreakdown.incomplete += 1;
        break;
      case 'unverifiable':
        integrityBreakdown.unverifiable += 1;
        break;
      case 'missing_verification':
        integrityBreakdown.missingVerification += 1;
        break;
    }
  }

  const evaluatedDenominator =
    evaluationCounts.approved +
    evaluationCounts.rejected +
    evaluationCounts.manualReview +
    evaluationCounts.indeterminate;

  return {
    dimension,
    key,
    totalRecords: records.length,
    uniqueWorkflowCount: workflowIds.size,
    evaluationCounts,
    approvalRate: roundPct(evaluationCounts.approved, evaluatedDenominator),
    rejectionRate: roundPct(evaluationCounts.rejected, evaluatedDenominator),
    manualReviewRate: roundPct(evaluationCounts.manualReview, evaluatedDenominator),
    completenessRate:
      records.length > 0
        ? Number(((completenessSum / records.length) * 100).toFixed(2))
        : null,
    missingEvidenceCount,
    failedVerificationCount: integrityBreakdown.invalid,
    integrityBreakdown,
    sourceEvidenceIds: evidenceIds,
    sourceWorkflowIds: Array.from(workflowIds),
  };
}

export interface AggregateEvidenceOptions {
  dimensions?: AggregationDimension[];
  interval?: TimeInterval;
}

/**
 * Aggregates evidence records across requested dimensions after deduplicating
 * by `evidenceId`. Distinguishes missing evidence from failed verification.
 */
export function aggregateEvidence(
  records: EvidenceRecord[],
  options: AggregateEvidenceOptions = {},
): EvidenceAggregationResult {
  const dimensions = options.dimensions ?? [...ALL_AGGREGATION_DIMENSIONS];
  const interval = options.interval ?? 'daily';
  const deduped = deduplicateEvidence(records);

  const uniqueWorkflows = new Set(deduped.unique.map((r) => r.workflowId));
  const totalCompleteness = deduped.unique.reduce((acc, r) => acc + r.completenessScore, 0);
  const overallCompletenessRate =
    deduped.unique.length > 0
      ? Number(((totalCompleteness / deduped.unique.length) * 100).toFixed(2))
      : null;

  const bucketsByDimension: Record<AggregationDimension, AggregatedBucket[]> = {
    policy_version: [],
    workflow_type: [],
    evaluation_decision: [],
    evidence_category: [],
    environment: [],
    time_period: [],
  };

  for (const dimension of dimensions) {
    const grouped = new Map<string, EvidenceRecord[]>();
    for (const record of deduped.unique) {
      const key = getDimensionKey(record, dimension, interval);
      const list = grouped.get(key);
      if (list) {
        list.push(record);
      } else {
        grouped.set(key, [record]);
      }
    }

    const sortedKeys = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));
    bucketsByDimension[dimension] = sortedKeys.map((key) =>
      buildBucket(dimension, key, grouped.get(key)!),
    );
  }

  return {
    totalInputRecords: records.length,
    uniqueRecordCount: deduped.unique.length,
    duplicateCount: deduped.duplicateCount,
    duplicateEvidenceIds: deduped.duplicateIds,
    uniqueWorkflowCount: uniqueWorkflows.size,
    overallCompletenessRate,
    bucketsByDimension,
  };
}
