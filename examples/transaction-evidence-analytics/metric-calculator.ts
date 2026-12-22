import { STANDARD_METRIC_DEFINITIONS } from './analytics-model';
import { deduplicateEvidence } from './evidence-aggregator';
import {
  DataCompletenessState,
  EvidenceRecord,
  MetricCategory,
  MetricResult,
  MetricScope,
} from './types';

export const DEFAULT_MIN_SAMPLE_SIZE = 5;

function getScope(definitionId: string): MetricScope {
  return STANDARD_METRIC_DEFINITIONS[definitionId]?.scope ?? 'application_compliance';
}

function uniqueWorkflows(records: EvidenceRecord[]): string[] {
  return Array.from(new Set(records.map((r) => r.workflowId)));
}

export function calculateCountMetric(
  records: EvidenceRecord[],
  predicate: (record: EvidenceRecord) => boolean,
  definitionId: string,
  category: MetricCategory,
): MetricResult {
  const matched = records.filter(predicate);
  return {
    definitionId,
    category,
    kind: 'count',
    scope: getScope(definitionId),
    value: matched.length,
    sampleSize: records.length,
    insufficientSample: false,
    dataCompleteness: records.length === 0 ? 'empty' : 'complete',
    sourceEvidenceIds: matched.map((r) => r.evidenceId),
    sourceWorkflowIds: uniqueWorkflows(matched),
    warnings: records.length === 0 ? ['Empty dataset: count is 0 with zero sample size.'] : [],
  };
}

export function calculatePercentageMetric(
  numeratorCount: number,
  denominatorCount: number,
  definitionId: string,
  category: MetricCategory,
  sourceEvidenceIds: string[],
  sourceWorkflowIds: string[],
  minSampleSize: number = DEFAULT_MIN_SAMPLE_SIZE,
): MetricResult {
  const warnings: string[] = [];
  if (denominatorCount === 0) {
    warnings.push('Denominator is 0; percentage cannot be computed (returning null).');
    return {
      definitionId,
      category,
      kind: 'percentage',
      scope: getScope(definitionId),
      value: null,
      sampleSize: 0,
      numerator: numeratorCount,
      denominator: 0,
      minSampleSizeRequired: minSampleSize,
      insufficientSample: true,
      dataCompleteness: 'empty',
      sourceEvidenceIds,
      sourceWorkflowIds,
      warnings,
    };
  }

  const insufficientSample = denominatorCount < minSampleSize;
  if (insufficientSample) {
    warnings.push(
      `Sample size (${denominatorCount}) is below recommended minimum (${minSampleSize}); percentage may be noisy.`,
    );
  }

  const value = Number(((numeratorCount / denominatorCount) * 100).toFixed(2));
  return {
    definitionId,
    category,
    kind: 'percentage',
    scope: getScope(definitionId),
    value,
    sampleSize: denominatorCount,
    numerator: numeratorCount,
    denominator: denominatorCount,
    minSampleSizeRequired: minSampleSize,
    insufficientSample,
    dataCompleteness: 'complete',
    sourceEvidenceIds,
    sourceWorkflowIds,
    warnings,
  };
}

export function calculateRatioMetric(
  numerator: number,
  denominator: number,
  definitionId: string,
  category: MetricCategory,
  sourceEvidenceIds: string[],
  sourceWorkflowIds: string[],
): MetricResult {
  const warnings: string[] = [];
  if (denominator === 0) {
    warnings.push('Denominator is 0; ratio cannot be computed (returning null).');
    return {
      definitionId,
      category,
      kind: 'ratio',
      scope: getScope(definitionId),
      value: null,
      sampleSize: 0,
      numerator,
      denominator: 0,
      insufficientSample: true,
      dataCompleteness: 'empty',
      sourceEvidenceIds,
      sourceWorkflowIds,
      warnings,
    };
  }

  return {
    definitionId,
    category,
    kind: 'ratio',
    scope: getScope(definitionId),
    value: Number((numerator / denominator).toFixed(4)),
    sampleSize: denominator,
    numerator,
    denominator,
    insufficientSample: false,
    dataCompleteness: 'complete',
    sourceEvidenceIds,
    sourceWorkflowIds,
    warnings,
  };
}

export interface NumericSamplePoint {
  value: number;
  evidenceId: string;
  workflowId: string;
}

export interface MinMaxAverageResult {
  min: MetricResult;
  max: MetricResult;
  average: MetricResult;
}

export function calculateMinMaxAverageMetrics(
  samples: NumericSamplePoint[],
  baseDefinitionId: string,
  category: MetricCategory,
  minSampleSize: number = DEFAULT_MIN_SAMPLE_SIZE,
): MinMaxAverageResult {
  const evidenceIds = samples.map((s) => s.evidenceId);
  const workflowIds = Array.from(new Set(samples.map((s) => s.workflowId)));

  if (samples.length === 0) {
    const emptyBase = {
      category,
      scope: getScope(baseDefinitionId),
      value: null,
      sampleSize: 0,
      minSampleSizeRequired: minSampleSize,
      insufficientSample: true,
      dataCompleteness: 'empty' as DataCompletenessState,
      sourceEvidenceIds: [],
      sourceWorkflowIds: [],
      warnings: ['No numeric samples available; min/max/average are null.'],
    };
    return {
      min: { ...emptyBase, definitionId: `${baseDefinitionId}_min`, kind: 'min' },
      max: { ...emptyBase, definitionId: `${baseDefinitionId}_max`, kind: 'max' },
      average: { ...emptyBase, definitionId: baseDefinitionId, kind: 'average' },
    };
  }

  let minVal = samples[0].value;
  let maxVal = samples[0].value;
  let sum = 0;
  for (const s of samples) {
    if (s.value < minVal) minVal = s.value;
    if (s.value > maxVal) maxVal = s.value;
    sum += s.value;
  }

  const insufficientSample = samples.length < minSampleSize;
  const warnings = insufficientSample
    ? [
        `Sample size (${samples.length}) is below minimum (${minSampleSize}); average may be misleading.`,
      ]
    : [];

  const avgVal = Number((sum / samples.length).toFixed(2));
  const shared = {
    category,
    scope: getScope(baseDefinitionId),
    sampleSize: samples.length,
    minSampleSizeRequired: minSampleSize,
    insufficientSample,
    dataCompleteness: 'complete' as DataCompletenessState,
    sourceEvidenceIds: evidenceIds,
    sourceWorkflowIds: workflowIds,
    warnings,
  };

  return {
    min: { ...shared, definitionId: `${baseDefinitionId}_min`, kind: 'min', value: minVal },
    max: { ...shared, definitionId: `${baseDefinitionId}_max`, kind: 'max', value: maxVal },
    average: { ...shared, definitionId: baseDefinitionId, kind: 'average', value: avgVal },
  };
}

export function calculateDistributionMetric(
  records: EvidenceRecord[],
  keySelector: (record: EvidenceRecord) => string,
  definitionId: string,
  category: MetricCategory,
): MetricResult {
  const distribution: Record<string, number> = {};
  for (const record of records) {
    const key = keySelector(record);
    distribution[key] = (distribution[key] ?? 0) + 1;
  }

  return {
    definitionId,
    category,
    kind: 'distribution',
    scope: getScope(definitionId),
    value: records.length,
    sampleSize: records.length,
    insufficientSample: false,
    dataCompleteness: records.length === 0 ? 'empty' : 'complete',
    distribution,
    sourceEvidenceIds: records.map((r) => r.evidenceId),
    sourceWorkflowIds: uniqueWorkflows(records),
    warnings: records.length === 0 ? ['Empty dataset: distribution is empty.'] : [],
  };
}

/**
 * Computes the standard suite of compliance and reference metrics over
 * deduplicated evidence records.
 */
export function computeStandardMetrics(
  rawRecords: EvidenceRecord[],
  options: { minSampleSize?: number } = {},
): MetricResult[] {
  const minSampleSize = options.minSampleSize ?? DEFAULT_MIN_SAMPLE_SIZE;
  const { unique: records } = deduplicateEvidence(rawRecords);

  const uniqueWorkflowIds = uniqueWorkflows(records);
  const evaluatedRecords = records.filter((r) => r.evaluationOutcome !== undefined);
  const approvedRecords = evaluatedRecords.filter((r) => r.evaluationOutcome === 'approved');
  const rejectedRecords = evaluatedRecords.filter((r) => r.evaluationOutcome === 'rejected');
  const manualReviewRecords = evaluatedRecords.filter(
    (r) => r.evaluationOutcome === 'manual_review',
  );

  // Workflow-level status sets
  const authorizedWorkflowIds = new Set<string>();
  const submittedWorkflowIds = new Set<string>();
  const confirmedWorkflowIds = new Set<string>();

  for (const r of records) {
    if (
      r.workflowStatus === 'authorized' ||
      r.workflowStatus === 'submitted' ||
      r.workflowStatus === 'confirmed'
    ) {
      authorizedWorkflowIds.add(r.workflowId);
    }
    if (r.workflowStatus === 'submitted' || r.workflowStatus === 'confirmed') {
      submittedWorkflowIds.add(r.workflowId);
    }
    if (r.workflowStatus === 'confirmed' || r.ledgerConfirmed === true) {
      confirmedWorkflowIds.add(r.workflowId);
      submittedWorkflowIds.add(r.workflowId);
    }
  }

  const durationSamples: NumericSamplePoint[] = records
    .filter((r): r is EvidenceRecord & { processingDurationMs: number } =>
      typeof r.processingDurationMs === 'number' && Number.isFinite(r.processingDurationMs),
    )
    .map((r) => ({
      value: r.processingDurationMs,
      evidenceId: r.evidenceId,
      workflowId: r.workflowId,
    }));

  const durationStats = calculateMinMaxAverageMetrics(
    durationSamples,
    'evaluation_duration_avg_ms',
    'policy_evaluation',
    minSampleSize,
  );

  const completenessSum = records.reduce((acc, r) => acc + r.completenessScore, 0);
  const completenessMetric = calculatePercentageMetric(
    completenessSum,
    records.length,
    'evidence_completeness_rate',
    'evidence_integrity',
    records.map((r) => r.evidenceId),
    uniqueWorkflowIds,
    minSampleSize,
  );

  const validIntegrityRecords = records.filter((r) => r.integrityStatus === 'valid');
  const invalidIntegrityRecords = records.filter((r) => r.integrityStatus === 'invalid');

  const totalAccessEvents = records.reduce((acc, r) => acc + (r.accessEventsCount ?? 0), 0);
  const totalUnauthorizedAttempts = records.reduce(
    (acc, r) => acc + (r.unauthorizedAccessAttempts ?? 0),
    0,
  );

  return [
    {
      definitionId: 'total_workflows_evaluated',
      category: 'policy_evaluation',
      kind: 'count',
      scope: 'application_compliance',
      value: uniqueWorkflowIds.length,
      sampleSize: records.length,
      insufficientSample: false,
      dataCompleteness: records.length === 0 ? 'empty' : 'complete',
      sourceEvidenceIds: records.map((r) => r.evidenceId),
      sourceWorkflowIds: uniqueWorkflowIds,
      warnings: records.length === 0 ? ['Empty dataset: 0 workflows evaluated.'] : [],
    },
    calculatePercentageMetric(
      approvedRecords.length,
      evaluatedRecords.length,
      'policy_approval_rate',
      'policy_evaluation',
      approvedRecords.map((r) => r.evidenceId),
      uniqueWorkflows(approvedRecords),
      minSampleSize,
    ),
    calculatePercentageMetric(
      rejectedRecords.length,
      evaluatedRecords.length,
      'policy_rejection_rate',
      'policy_evaluation',
      rejectedRecords.map((r) => r.evidenceId),
      uniqueWorkflows(rejectedRecords),
      minSampleSize,
    ),
    calculatePercentageMetric(
      manualReviewRecords.length,
      evaluatedRecords.length,
      'policy_manual_review_rate',
      'policy_evaluation',
      manualReviewRecords.map((r) => r.evidenceId),
      uniqueWorkflows(manualReviewRecords),
      minSampleSize,
    ),
    durationStats.average,
    calculatePercentageMetric(
      authorizedWorkflowIds.size,
      uniqueWorkflowIds.length,
      'authorization_completion_rate',
      'authorization',
      records.filter((r) => authorizedWorkflowIds.has(r.workflowId)).map((r) => r.evidenceId),
      Array.from(authorizedWorkflowIds),
      minSampleSize,
    ),
    calculatePercentageMetric(
      submittedWorkflowIds.size,
      uniqueWorkflowIds.length,
      'submission_rate',
      'transaction_submission',
      records.filter((r) => submittedWorkflowIds.has(r.workflowId)).map((r) => r.evidenceId),
      Array.from(submittedWorkflowIds),
      minSampleSize,
    ),
    calculatePercentageMetric(
      confirmedWorkflowIds.size,
      submittedWorkflowIds.size,
      'ledger_confirmation_rate',
      'ledger_outcome',
      records.filter((r) => confirmedWorkflowIds.has(r.workflowId)).map((r) => r.evidenceId),
      Array.from(confirmedWorkflowIds),
      minSampleSize,
    ),
    completenessMetric,
    calculatePercentageMetric(
      validIntegrityRecords.length,
      records.length,
      'integrity_valid_rate',
      'evidence_integrity',
      validIntegrityRecords.map((r) => r.evidenceId),
      uniqueWorkflows(validIntegrityRecords),
      minSampleSize,
    ),
    calculatePercentageMetric(
      invalidIntegrityRecords.length,
      records.length,
      'integrity_failure_rate',
      'evidence_integrity',
      invalidIntegrityRecords.map((r) => r.evidenceId),
      uniqueWorkflows(invalidIntegrityRecords),
      minSampleSize,
    ),
    calculateCountMetric(
      records,
      (r) => r.retentionStatus === 'preservation_hold' || r.preservationHold === true,
      'retention_preservation_hold_count',
      'evidence_retention',
    ),
    {
      definitionId: 'total_access_events',
      category: 'access_activity',
      kind: 'count',
      scope: 'application_compliance',
      value: totalAccessEvents,
      sampleSize: records.length,
      insufficientSample: false,
      dataCompleteness: records.length === 0 ? 'empty' : 'complete',
      sourceEvidenceIds: records
        .filter((r) => (r.accessEventsCount ?? 0) > 0)
        .map((r) => r.evidenceId),
      sourceWorkflowIds: uniqueWorkflows(records.filter((r) => (r.accessEventsCount ?? 0) > 0)),
      warnings: [],
    },
    {
      definitionId: 'unauthorized_access_attempt_count',
      category: 'access_activity',
      kind: 'count',
      scope: 'application_compliance',
      value: totalUnauthorizedAttempts,
      sampleSize: records.length,
      insufficientSample: false,
      dataCompleteness: records.length === 0 ? 'empty' : 'complete',
      sourceEvidenceIds: records
        .filter((r) => (r.unauthorizedAccessAttempts ?? 0) > 0)
        .map((r) => r.evidenceId),
      sourceWorkflowIds: uniqueWorkflows(
        records.filter((r) => (r.unauthorizedAccessAttempts ?? 0) > 0),
      ),
      warnings: [],
    },
  ];
}
