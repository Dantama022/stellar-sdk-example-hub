/**
 * Shared models for application-level Stellar transaction compliance audit
 * telemetry collection, normalization, validation, deduplication, consistency
 * checking, quality scoring, and reporting (ISSUE-553).
 *
 * Application-level observability example only; not a Stellar protocol capability
 * and requires no external monitoring platform or live Stellar network access.
 */

export const TELEMETRY_DISCLAIMER =
  'Application-level telemetry data-quality validation only. Scores and findings ' +
  'reflect synthetic or local telemetry batches and do not represent Stellar protocol ' +
  'telemetry, SLO compliance, or production monitoring availability.';

export type TelemetryCategory =
  | 'audit_event_ingestion'
  | 'transaction_processing'
  | 'evidence_storage'
  | 'evidence_retrieval'
  | 'service_availability'
  | 'request_latency'
  | 'queue_processing'
  | 'dependency_health';

export type MetricUnit =
  | 'count'
  | 'bytes'
  | 'kb'
  | 'mb'
  | 'ms'
  | 's'
  | 'us'
  | 'min'
  | 'percent'
  | 'ratio'
  | 'status';

export type UnitDimension =
  | 'count'
  | 'bytes'
  | 'duration'
  | 'percentage'
  | 'boolean_status';

export type TelemetrySeverity = 'critical' | 'error' | 'warning' | 'info';

export type RecordDisposition = 'accepted' | 'rejected' | 'duplicate';

export type AcceptedQualityFlag = 'clean' | 'suspicious' | 'incomplete';

export type DuplicateReason =
  | 'exact_duplicate'
  | 'repeated_event_id'
  | 'conflicting_duplicate'
  | 'potential_duplicate'
  | 'repeated_batch';

export interface ServiceIdentifierSpec {
  canonicalId: string;
  displayName: string;
  aliases: string[];
  categories: TelemetryCategory[];
}

export interface MetricDefinition {
  metricName: string;
  category: TelemetryCategory;
  dimension: UnitDimension;
  canonicalUnit: MetricUnit;
  allowedUnits: MetricUnit[];
  minValue: number;
  maxValue: number;
  suspiciousBelow?: number;
  suspiciousAbove?: number;
  integerExpected?: boolean;
  expectedIntervalSeconds: number;
  description: string;
}

export interface TelemetrySourceMetadata {
  sourceSystem: string;
  collectorId: string;
  environment?: string;
  ingestionChannel?: string;
  region?: string;
  schemaVersion?: string;
  batchId?: string;
}

/** Raw untrusted telemetry event record as received from JSON fixtures. */
export interface RawTelemetryEvent {
  eventId?: unknown;
  serviceId?: unknown;
  category?: unknown;
  metricName?: unknown;
  value?: unknown;
  unit?: unknown;
  timestamp?: unknown;
  source?: unknown;
  tags?: unknown;
}

export interface TelemetryTransformation {
  field: string;
  from: string;
  to: string;
  reason: string;
}

export interface TelemetryEvent {
  recordId: string;
  eventId: string;
  serviceId: string;
  rawServiceId: string;
  serviceRecognized: boolean;
  category: TelemetryCategory;
  metricName: string;
  timestampUtc: string;
  timestampMs: number;
  rawTimestamp: string;
  source: TelemetrySourceMetadata;
  sourceMetadataComplete: boolean;
  tags: Record<string, string>;
  batchId: string;
  arrivalIndex: number;
}

export interface MeasurementRecord extends TelemetryEvent {
  value: number;
  rawValue: number;
  unit: MetricUnit;
  rawUnit: string;
  normalizedRawUnit: MetricUnit | string;
  disposition: RecordDisposition;
  qualityFlag: AcceptedQualityFlag;
  transformations: TelemetryTransformation[];
  originalRecord: unknown;
  fingerprint: string;
}

export interface DataQualityFinding {
  findingId: string;
  code: string;
  dimension:
    | 'completeness'
    | 'validity'
    | 'uniqueness'
    | 'consistency'
    | 'timestamp_reliability'
    | 'source_traceability';
  severity: TelemetrySeverity;
  recordId?: string;
  eventId?: string;
  serviceId?: string;
  metricName?: string;
  message: string;
  recommendedAction: string;
}

export interface RecordValidationResult {
  recordId: string;
  eventId: string | null;
  arrivalIndex: number;
  valid: boolean;
  disposition: RecordDisposition;
  qualityFlag?: AcceptedQualityFlag;
  findings: DataQualityFinding[];
  normalized?: MeasurementRecord;
  originalRecord: unknown;
}

export interface DiscardedDuplicateRecord {
  recordId: string;
  eventId: string;
  batchId: string;
  reason: DuplicateReason;
  matchedRecordId: string | null;
  matchedEventId: string | null;
  discarded: boolean;
  explanation: string;
  differingFields: string[];
  originalRecord: unknown;
}

export interface MissingIntervalRecord {
  serviceId: string;
  metricName: string;
  previousTimestampUtc: string;
  nextTimestampUtc: string;
  expectedIntervalSeconds: number;
  gapSeconds: number;
  estimatedMissedSamples: number;
}

export interface DeduplicationResult {
  uniqueRecords: MeasurementRecord[];
  duplicateRecords: DiscardedDuplicateRecord[];
  potentialDuplicates: DiscardedDuplicateRecord[];
  findings: DataQualityFinding[];
  exactCount: number;
  repeatedEventIdCount: number;
  conflictingCount: number;
  potentialCount: number;
  repeatedBatchCount: number;
}

export interface ConsistencyCheckResult {
  missingIntervals: MissingIntervalRecord[];
  outOfOrderCount: number;
  inconsistentUnitMetrics: string[];
  serviceIdChanges: Array<{
    collectorId: string;
    metricName: string;
    observedRawServiceIds: string[];
    observedCanonicalServiceIds: string[];
  }>;
  contradictionCount: number;
  findings: DataQualityFinding[];
}

export interface QualityDimensionWeights {
  completeness: number;
  validity: number;
  uniqueness: number;
  consistency: number;
  timestampReliability: number;
  sourceTraceability: number;
}

export interface QualityDimensionScore {
  dimension: keyof QualityDimensionWeights;
  score: number;
  weight: number;
  weightedContribution: number;
  findingCount: number;
  formulaNote: string;
}

export type QualityRating = 'excellent' | 'good' | 'fair' | 'poor' | 'critical';

export interface TelemetryQualityScore {
  overallScore: number;
  rawWeightedScore: number;
  scoreCapped: boolean;
  capReason: string | null;
  hasCriticalFailures: boolean;
  rating: QualityRating;
  dimensions: QualityDimensionScore[];
  formula: string;
  contributingFindingCodes: string[];
}

export interface IngestionSummary {
  batchId: string;
  ingestedAt: string;
  totalReceived: number;
  acceptedCount: number;
  cleanCount: number;
  suspiciousCount: number;
  incompleteCount: number;
  rejectedCount: number;
  duplicateCount: number;
  potentialDuplicateCount: number;
  exactDuplicateCount: number;
  repeatedEventIdCount: number;
  conflictingDuplicateCount: number;
  repeatedBatchCount: number;
  missingIntervalCount: number;
  transformationCount: number;
}

export interface TelemetryQualityReport {
  reportId: string;
  generatedAt: string;
  summary: IngestionSummary;
  qualityScore: TelemetryQualityScore;
  acceptedRecords: MeasurementRecord[];
  rejectedRecords: RecordValidationResult[];
  duplicateRecords: DiscardedDuplicateRecord[];
  potentialDuplicates: DiscardedDuplicateRecord[];
  missingIntervals: MissingIntervalRecord[];
  validationErrors: DataQualityFinding[];
  findings: DataQualityFinding[];
  recommendedActions: string[];
  limitations: string[];
  disclaimer: string;
}

export interface TelemetryRegistryConfig {
  services: readonly ServiceIdentifierSpec[];
  metrics: readonly MetricDefinition[];
  requiredSourceFields: readonly (keyof TelemetrySourceMetadata)[];
  recommendedSourceFields: readonly (keyof TelemetrySourceMetadata)[];
  futureToleranceSeconds: number;
  maxRecordAgeDays: number;
  potentialDuplicateWindowSeconds: number;
  discardPotentialDuplicates: boolean;
  intervalToleranceRatio: number;
  scoreWeights: QualityDimensionWeights;
  criticalRejectionRateThreshold: number;
  criticalScoreCap: number;
}

/** Deterministic unit-dimension map used by normalizer and schema validator. */
export const UNIT_DIMENSIONS: Record<MetricUnit, UnitDimension> = {
  count: 'count',
  bytes: 'bytes',
  kb: 'bytes',
  mb: 'bytes',
  ms: 'duration',
  s: 'duration',
  us: 'duration',
  min: 'duration',
  percent: 'percentage',
  ratio: 'percentage',
  status: 'boolean_status',
};

/** Multiplicative conversion factor to the dimension's canonical unit. */
export const UNIT_TO_CANONICAL_FACTOR: Record<MetricUnit, number> = {
  count: 1,
  bytes: 1,
  kb: 1024,
  mb: 1024 * 1024,
  ms: 1,
  s: 1000,
  us: 0.001,
  min: 60000,
  percent: 1,
  ratio: 100,
  status: 1,
};

export const DIMENSION_CANONICAL_UNIT: Record<UnitDimension, MetricUnit> = {
  count: 'count',
  bytes: 'bytes',
  duration: 'ms',
  percentage: 'percent',
  boolean_status: 'status',
};

export const TELEMETRY_SEVERITY_RANK: Record<TelemetrySeverity, number> = {
  critical: 0,
  error: 1,
  warning: 2,
  info: 3,
};

export const DEFAULT_SCORE_WEIGHTS: QualityDimensionWeights = {
  completeness: 0.2,
  validity: 0.25,
  uniqueness: 0.15,
  consistency: 0.15,
  timestampReliability: 0.15,
  sourceTraceability: 0.1,
};

export function roundTelemetryNumber(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}