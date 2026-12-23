/**
 * Shared models and deterministic time/math utilities for application-level
 * Stellar transaction compliance telemetry anomaly detection, cross-service
 * correlation, incident timeline reconstruction, and root-cause hypothesis
 * ranking (ISSUE-554).
 *
 * Application-level observability example only; not a Stellar protocol capability.
 * Statistical and temporal correlation never constitutes proof of causation.
 */
import type { MeasurementRecord } from './telemetry-types';

export const ANOMALY_INVESTIGATION_DISCLAIMER =
  'Application-level telemetry anomaly analysis only. Correlation relationships and ' +
  'ranked root-cause hypotheses reflect deterministic temporal, statistical, and ' +
  'dependency-graph proximity over local fixtures and do not prove causation or ' +
  'represent a Stellar protocol capability.';

export type AnomalySeverity = 'critical' | 'high' | 'medium' | 'low';

export type AnomalyDetectionMethod =
  | 'static_threshold'
  | 'std_dev'
  | 'percentage_deviation'
  | 'rolling_average_spike'
  | 'rate_of_change'
  | 'state_change'
  | 'missing_interval';

export type AnomalyPattern =
  | 'processing_delay_spike'
  | 'retrieval_success_drop'
  | 'latency_anomaly'
  | 'queue_backlog_growth'
  | 'availability_change'
  | 'failure_rate_increase'
  | 'dependency_degradation'
  | 'irregular_interval'
  | 'generic_anomaly';

export type CorrelationLinkType =
  | 'dependency_propagation'
  | 'transitive_dependency'
  | 'shared_dependency'
  | 'same_service_cascade'
  | 'shared_metric_context';

export type TimelineEntryType =
  | 'observation'
  | 'service_health_change'
  | 'anomaly_detected'
  | 'recovery_observation';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface TelemetryObservation {
  observationId: string;
  eventId: string;
  serviceId: string;
  metricName: string;
  value: number;
  unit: string;
  timestampUtc: string;
  timestampMs: number;
  collectorId?: string;
  sourceRef: string;
  tags?: Record<string, string>;
}

export interface ServiceDependencyEdge {
  /** Service that relies on `toServiceId`. */
  fromServiceId: string;
  /** Upstream dependency relied upon by `fromServiceId`. */
  toServiceId: string;
  dependencyType: 'required' | 'optional';
  description?: string;
}

export interface BaselineConfig {
  windowStartUtc?: string;
  windowEndUtc?: string;
  minSamples: number;
  rollingWindowSize: number;
  stdDevThreshold: number;
  percentageDeviationThreshold: number;
  expectedIntervalSeconds: number;
  intervalToleranceRatio?: number;
  staticMinThreshold?: number;
  staticMaxThreshold?: number;
}

export interface RollingAveragePoint {
  observationId: string;
  timestampUtc: string;
  value: number;
  rollingAverage: number;
  windowSize: number;
}

export interface BaselineMeasurement {
  serviceId: string;
  metricName: string;
  unit: string;
  windowStartUtc: string | null;
  windowEndUtc: string | null;
  sampleCount: number;
  requiredMinSamples: number;
  sufficient: boolean;
  insufficientDataReason: string | null;
  mean: number | null;
  /** Population standard deviation: sqrt((1/N) * sum((x_i - mean)^2)). */
  stdDev: number | null;
  minObserved: number | null;
  maxObserved: number | null;
  latestRollingAverage: number | null;
  rollingAverages: RollingAveragePoint[];
  stdDevLowerBound: number | null;
  stdDevUpperBound: number | null;
  pctLowerBound: number | null;
  pctUpperBound: number | null;
  staticMinThreshold: number | null;
  staticMaxThreshold: number | null;
  expectedIntervalSeconds: number;
  sourceRefs: string[];
}

export interface InsufficientBaselineNotice {
  serviceId: string;
  metricName: string;
  sampleCount: number;
  requiredMinSamples: number;
  reason: string;
}

export interface AnomalyRule {
  ruleId: string;
  metricName: string;
  pattern: AnomalyPattern;
  direction: 'above' | 'below' | 'both' | 'change';
  enabledMethods: AnomalyDetectionMethod[];
  severity: AnomalySeverity;
  staticMin?: number;
  staticMax?: number;
  stdDevThreshold?: number;
  percentageDeviationThreshold?: number;
  rollingSpikePercentThreshold?: number;
  /** Absolute change per minute triggering rate_of_change anomaly. */
  growthRatePerMinuteThreshold?: number;
  expectedIntervalSeconds?: number;
  intervalToleranceRatio?: number;
  minBaselineSamples?: number;
  rollingWindowSize?: number;
  description: string;
  methodLimitations: string;
}

export interface AnomalyFinding {
  findingId: string;
  ruleId: string;
  serviceId: string;
  metricName: string;
  pattern: AnomalyPattern;
  severity: AnomalySeverity;
  detectionMethod: AnomalyDetectionMethod;
  triggeredMethods: AnomalyDetectionMethod[];
  windowStartUtc: string;
  windowEndUtc: string;
  timestampMs: number;
  observedValue: number | null;
  expectedValue: number | null;
  unit: string;
  deviationPercent: number | null;
  zScore: number | null;
  summary: string;
  evidence: string[];
  sourceRefs: string[];
  limitations: string;
}

export interface AnomalyDetectionResult {
  evaluatedAt: string;
  baselines: BaselineMeasurement[];
  findings: AnomalyFinding[];
  insufficientData: InsufficientBaselineNotice[];
}

export interface CorrelationConfig {
  /** Maximum timestamp difference (seconds) for two anomalies to be considered temporally aligned. */
  timeWindowSeconds: number;
  /** Minimum combined correlation score (0-1) required to link two findings. */
  minScoreToCorrelate: number;
  temporalWeight: number;
  directDependencyWeight: number;
  transitiveDependencyWeight: number;
  sharedDependencyWeight: number;
  sameServiceWeight: number;
  sharedMetricWeight: number;
}

export interface CorrelationRelationship {
  relationshipId: string;
  sourceFindingId: string;
  targetFindingId: string;
  linkType: CorrelationLinkType;
  score: number;
  timeDeltaSeconds: number;
  sharedDependencies: string[];
  dependencyPath: string[] | null;
  explanation: string;
  causationDisclaimer: string;
}

export interface IncidentCandidate {
  candidateId: string;
  findingIds: string[];
  affectedServices: string[];
  affectedMetrics: string[];
  windowStartUtc: string;
  windowEndUtc: string;
  highestSeverity: AnomalySeverity;
  relationshipIds: string[];
  sharedDependencies: string[];
  isMultiFinding: boolean;
  summary: string;
  causationDisclaimer: string;
}

export interface CorrelationAnalysisResult {
  relationships: CorrelationRelationship[];
  incidentCandidates: IncidentCandidate[];
  uncorrelatedFindingIds: string[];
}

export interface IncidentTimelineEntry {
  entryId: string;
  timestampUtc: string;
  timestampMs: number;
  entryType: TimelineEntryType;
  serviceId: string;
  metricName: string;
  severity?: AnomalySeverity;
  summary: string;
  sourceRefs: string[];
}

export interface IncidentTimeline {
  candidateId: string;
  windowStartUtc: string;
  windowEndUtc: string;
  possibleTriggerEntryId: string | null;
  possibleTriggerNote: string | null;
  recoveryObserved: boolean;
  recoveryEntryIds: string[];
  entries: IncidentTimelineEntry[];
}

export interface RootCauseHypothesis {
  hypothesisId: string;
  candidateId: string;
  rank: number;
  suspectedServiceId: string;
  title: string;
  confidenceScore: number;
  confidenceLevel: ConfidenceLevel;
  supportingEvidence: string[];
  contradictoryEvidence: string[];
  confidenceExplanation: string;
  sourceRefs: string[];
  causationNotice: string;
}

export interface InvestigationSummary {
  totalHistoricalObservations: number;
  totalEvaluationObservations: number;
  baselineCount: number;
  insufficientBaselineCount: number;
  anomalyCount: number;
  relationshipCount: number;
  incidentCandidateCount: number;
  uncorrelatedAnomalyCount: number;
}

export interface AnomalyInvestigationReport {
  reportId: string;
  generatedAt: string;
  evaluationWindow: {
    startUtc: string | null;
    endUtc: string | null;
  };
  incidentSummary: InvestigationSummary;
  affectedServices: string[];
  baselines: BaselineMeasurement[];
  insufficientDataSeries: InsufficientBaselineNotice[];
  detectedAnomalies: AnomalyFinding[];
  correlatedRelationships: CorrelationRelationship[];
  incidentCandidates: IncidentCandidate[];
  timelines: IncidentTimeline[];
  hypothesesByIncident: Record<string, RootCauseHypothesis[]>;
  evidenceReferences: string[];
  unresolvedQuestions: string[];
  suggestedInvestigationSteps: string[];
  limitations: string[];
  disclaimer: string;
}

export const ANOMALY_SEVERITY_RANK: Record<AnomalySeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function roundAnomalyNumber(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function parseAnomalyTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new TypeError(`Invalid ISO-8601 timestamp: "${iso}".`);
  }
  return ms;
}

/** Converts an ISSUE-553 validated MeasurementRecord into a TelemetryObservation. */
export function observationFromMeasurement(record: MeasurementRecord): TelemetryObservation {
  return {
    observationId: record.recordId,
    eventId: record.eventId,
    serviceId: record.serviceId,
    metricName: record.metricName,
    value: record.value,
    unit: record.unit,
    timestampUtc: record.timestampUtc,
    timestampMs: record.timestampMs,
    collectorId: record.source.collectorId || undefined,
    sourceRef: `${record.source.sourceSystem || 'local'}:${record.eventId}`,
    tags: { ...record.tags },
  };
}