/**
 * Orchestrates batch telemetry ingestion from local JSON files or arrays,
 * chaining schema validation, normalization, deterministic deduplication,
 * cross-record consistency checking, and quality scoring (ISSUE-553).
 */
import * as fs from 'fs';
import { checkTelemetryConsistency } from './telemetry-consistency-checker';
import {
  DeduplicationState,
  createDeduplicationState,
  deduplicateTelemetryRecords,
} from './telemetry-deduplicator';
import { scoreTelemetryQuality } from './telemetry-quality-scorer';
import { validateTelemetryRecord } from './telemetry-schema-validator';
import {
  DEFAULT_SCORE_WEIGHTS,
  DataQualityFinding,
  IngestionSummary,
  MeasurementRecord,
  RecordValidationResult,
  TELEMETRY_DISCLAIMER,
  TELEMETRY_SEVERITY_RANK,
  TelemetryQualityReport,
  TelemetryRegistryConfig,
} from './telemetry-types';

export interface IngestBatchInput {
  batchId: string;
  ingestedAt: string;
  records: readonly unknown[];
  config: TelemetryRegistryConfig;
  deduplicationState?: DeduplicationState;
  reportId?: string;
}

export interface IngestBatchOutput {
  report: TelemetryQualityReport;
  deduplicationState: DeduplicationState;
}

/** Loads raw telemetry JSON records from a local fixture file path. */
export function loadTelemetryFixtureFile(filePath: string): {
  batchId: string;
  records: unknown[];
} {
  const rawText = fs.readFileSync(filePath, 'utf8');
  const parsed: unknown = JSON.parse(rawText);
  if (Array.isArray(parsed)) {
    return { batchId: 'fixture-batch', records: parsed };
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.records)) {
      return {
        batchId: typeof obj.batchId === 'string' && obj.batchId.trim() ? obj.batchId : 'fixture-batch',
        records: obj.records,
      };
    }
  }
  throw new Error(
    `Telemetry fixture "${filePath}" must be a JSON array or an object containing a "records" array.`,
  );
}

/**
 * Ingests, normalizes, validates, deduplicates, checks consistency, and scores
 * a single batch of telemetry records. Pass the returned `deduplicationState`
 * into subsequent calls to detect repeated batch ingestion across calls.
 */
export function ingestTelemetryBatch(input: IngestBatchInput): IngestBatchOutput {
  const state = input.deduplicationState ?? createDeduplicationState();
  const config: TelemetryRegistryConfig = {
    ...input.config,
    scoreWeights: input.config.scoreWeights ?? DEFAULT_SCORE_WEIGHTS,
  };

  const validNormalized: MeasurementRecord[] = [];
  const rejectedRecords: RecordValidationResult[] = [];
  const validationFindings: DataQualityFinding[] = [];
  const validationErrors: DataQualityFinding[] = [];

  for (let i = 0; i < input.records.length; i += 1) {
    const res = validateTelemetryRecord(input.records[i], {
      batchId: input.batchId,
      arrivalIndex: i,
      referenceIso: input.ingestedAt,
      config,
    });
    validationFindings.push(...res.findings);
    if (!res.valid || !res.normalized) {
      rejectedRecords.push(res);
      validationErrors.push(
        ...res.findings.filter((f) => f.severity === 'error' || f.severity === 'critical'),
      );
    } else {
      validNormalized.push(res.normalized);
    }
  }

  const deduplication = deduplicateTelemetryRecords(validNormalized, {
    batchId: input.batchId,
    potentialDuplicateWindowSeconds: config.potentialDuplicateWindowSeconds,
    discardPotentialDuplicates: config.discardPotentialDuplicates,
    state,
  });

  const acceptedRecords = deduplication.uniqueRecords;
  const consistency = checkTelemetryConsistency(acceptedRecords, {
    metrics: config.metrics,
    intervalToleranceRatio: config.intervalToleranceRatio,
  });

  const allFindings = [
    ...validationFindings,
    ...deduplication.findings,
    ...consistency.findings,
  ].sort(
    (a, b) =>
      TELEMETRY_SEVERITY_RANK[a.severity] - TELEMETRY_SEVERITY_RANK[b.severity] ||
      a.code.localeCompare(b.code) ||
      a.findingId.localeCompare(b.findingId),
  );

  const qualityScore = scoreTelemetryQuality({
    totalReceived: input.records.length,
    acceptedRecords,
    rejectedCount: rejectedRecords.length,
    deduplication,
    consistency,
    allFindings,
    weights: config.scoreWeights,
    criticalRejectionRateThreshold: config.criticalRejectionRateThreshold,
    criticalScoreCap: config.criticalScoreCap,
  });

  const cleanCount = acceptedRecords.filter((r) => r.qualityFlag === 'clean').length;
  const suspiciousCount = acceptedRecords.filter((r) => r.qualityFlag === 'suspicious').length;
  const incompleteCount = acceptedRecords.filter((r) => r.qualityFlag === 'incomplete').length;
  const transformationCount = acceptedRecords.reduce(
    (sum, r) => sum + r.transformations.length,
    0,
  );

  const summary: IngestionSummary = {
    batchId: input.batchId,
    ingestedAt: input.ingestedAt,
    totalReceived: input.records.length,
    acceptedCount: acceptedRecords.length,
    cleanCount,
    suspiciousCount,
    incompleteCount,
    rejectedCount: rejectedRecords.length,
    duplicateCount: deduplication.duplicateRecords.length,
    potentialDuplicateCount: deduplication.potentialCount,
    exactDuplicateCount: deduplication.exactCount,
    repeatedEventIdCount: deduplication.repeatedEventIdCount,
    conflictingDuplicateCount: deduplication.conflictingCount,
    repeatedBatchCount: deduplication.repeatedBatchCount,
    missingIntervalCount: consistency.missingIntervals.length,
    transformationCount,
  };

  const actionSet = new Set<string>();
  for (const f of allFindings) {
    if (f.severity !== 'info') {
      actionSet.add(f.recommendedAction);
    }
  }

  const limitations = [
    'Validation operated strictly on local fixture records without external monitoring backends.',
    'Suspicious measurement values are flagged and preserved unmodified for audit traceability.',
    'Telemetry data quality does not evaluate SLO compliance (see ISSUE-552).',
  ];

  const report: TelemetryQualityReport = {
    reportId: input.reportId ?? `tqr-${input.batchId}`,
    generatedAt: input.ingestedAt,
    summary,
    qualityScore,
    acceptedRecords,
    rejectedRecords,
    duplicateRecords: deduplication.duplicateRecords,
    potentialDuplicates: deduplication.potentialDuplicates,
    missingIntervals: consistency.missingIntervals,
    validationErrors,
    findings: allFindings,
    recommendedActions: [...actionSet],
    limitations,
    disclaimer: TELEMETRY_DISCLAIMER,
  };

  return { report, deduplicationState: state };
}