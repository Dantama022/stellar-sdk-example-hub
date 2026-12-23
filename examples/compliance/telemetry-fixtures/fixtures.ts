/**
 * Default service catalog, metric definitions, registry configuration, and
 * loader helpers for ISSUE-553 telemetry fixtures.
 */
import * as path from 'path';
import { loadTelemetryFixtureFile } from '../telemetry-ingestion';
import {
  DEFAULT_SCORE_WEIGHTS,
  MetricDefinition,
  ServiceIdentifierSpec,
  TelemetryRegistryConfig,
} from '../telemetry-types';

export const DEFAULT_TELEMETRY_SERVICES: readonly ServiceIdentifierSpec[] = [
  {
    canonicalId: 'compliance-audit-ingest',
    displayName: 'Compliance Audit Event Ingestion',
    aliases: ['audit-ingest', 'audit_ingestion', 'ingest-svc'],
    categories: ['audit_event_ingestion', 'service_availability', 'request_latency'],
  },
  {
    canonicalId: 'compliance-tx-processor',
    displayName: 'Compliance Transaction Processor',
    aliases: ['tx-processor', 'tx_processor', 'transaction-processing'],
    categories: ['transaction_processing', 'service_availability', 'request_latency'],
  },
  {
    canonicalId: 'compliance-evidence-store',
    displayName: 'Compliance Evidence Storage',
    aliases: ['evidence-store', 'evidence_storage', 'ev-store'],
    categories: ['evidence_storage', 'service_availability'],
  },
  {
    canonicalId: 'compliance-evidence-api',
    displayName: 'Compliance Evidence Retrieval API',
    aliases: ['evidence-api', 'evidence_retrieval', 'ev-retrieval'],
    categories: ['evidence_retrieval', 'service_availability', 'request_latency'],
  },
  {
    canonicalId: 'compliance-queue-worker',
    displayName: 'Compliance Queue Worker',
    aliases: ['queue-worker', 'queue_processing', 'worker-queue'],
    categories: ['queue_processing', 'service_availability'],
  },
  {
    canonicalId: 'compliance-horizon-adapter',
    displayName: 'Horizon Read Dependency Adapter',
    aliases: ['horizon-adapter', 'dependency-horizon', 'horizon-dep'],
    categories: ['dependency_health', 'service_availability'],
  },
];

export const DEFAULT_TELEMETRY_METRICS: readonly MetricDefinition[] = [
  {
    metricName: 'audit.events_ingested',
    category: 'audit_event_ingestion',
    dimension: 'count',
    canonicalUnit: 'count',
    allowedUnits: ['count'],
    minValue: 0,
    maxValue: 10_000_000,
    suspiciousAbove: 500_000,
    integerExpected: true,
    expectedIntervalSeconds: 60,
    description: 'Count of compliance audit events ingested per interval.',
  },
  {
    metricName: 'audit.events_failed',
    category: 'audit_event_ingestion',
    dimension: 'count',
    canonicalUnit: 'count',
    allowedUnits: ['count'],
    minValue: 0,
    maxValue: 10_000_000,
    suspiciousAbove: 10_000,
    integerExpected: true,
    expectedIntervalSeconds: 60,
    description: 'Count of audit events that failed ingestion per interval.',
  },
  {
    metricName: 'tx.processed_count',
    category: 'transaction_processing',
    dimension: 'count',
    canonicalUnit: 'count',
    allowedUnits: ['count'],
    minValue: 0,
    maxValue: 5_000_000,
    suspiciousAbove: 200_000,
    integerExpected: true,
    expectedIntervalSeconds: 60,
    description: 'Count of Stellar transaction records processed at application layer.',
  },
  {
    metricName: 'evidence.storage_bytes',
    category: 'evidence_storage',
    dimension: 'bytes',
    canonicalUnit: 'bytes',
    allowedUnits: ['bytes', 'kb', 'mb'],
    minValue: 0,
    maxValue: 1e15,
    suspiciousAbove: 5e13,
    expectedIntervalSeconds: 300,
    description: 'Evidence repository disk utilization normalized to bytes.',
  },
  {
    metricName: 'evidence.retrieval_success_rate',
    category: 'evidence_retrieval',
    dimension: 'percentage',
    canonicalUnit: 'percent',
    allowedUnits: ['percent', 'ratio'],
    minValue: 0,
    maxValue: 100,
    suspiciousBelow: 90,
    expectedIntervalSeconds: 60,
    description: 'Evidence retrieval success percentage (0-100).',
  },
  {
    metricName: 'service.availability',
    category: 'service_availability',
    dimension: 'percentage',
    canonicalUnit: 'percent',
    allowedUnits: ['percent', 'ratio'],
    minValue: 0,
    maxValue: 100,
    suspiciousBelow: 95,
    expectedIntervalSeconds: 60,
    description: 'Service availability percentage (0-100).',
  },
  {
    metricName: 'request.latency_p50_ms',
    category: 'request_latency',
    dimension: 'duration',
    canonicalUnit: 'ms',
    allowedUnits: ['us', 'ms', 's', 'min'],
    minValue: 0,
    maxValue: 120_000,
    suspiciousAbove: 2_000,
    expectedIntervalSeconds: 60,
    description: 'Median request latency normalized to milliseconds.',
  },
  {
    metricName: 'request.latency_p99_ms',
    category: 'request_latency',
    dimension: 'duration',
    canonicalUnit: 'ms',
    allowedUnits: ['us', 'ms', 's', 'min'],
    minValue: 0,
    maxValue: 300_000,
    suspiciousAbove: 10_000,
    expectedIntervalSeconds: 60,
    description: '99th percentile request latency normalized to milliseconds.',
  },
  {
    metricName: 'queue.depth',
    category: 'queue_processing',
    dimension: 'count',
    canonicalUnit: 'count',
    allowedUnits: ['count'],
    minValue: 0,
    maxValue: 1_000_000,
    suspiciousAbove: 50_000,
    integerExpected: true,
    expectedIntervalSeconds: 60,
    description: 'Pending item count in compliance processing queue.',
  },
  {
    metricName: 'queue.oldest_item_age_ms',
    category: 'queue_processing',
    dimension: 'duration',
    canonicalUnit: 'ms',
    allowedUnits: ['us', 'ms', 's', 'min'],
    minValue: 0,
    maxValue: 86_400_000,
    suspiciousAbove: 600_000,
    expectedIntervalSeconds: 60,
    description: 'Age of oldest queued compliance item in milliseconds.',
  },
  {
    metricName: 'dependency.health',
    category: 'dependency_health',
    dimension: 'boolean_status',
    canonicalUnit: 'status',
    allowedUnits: ['status'],
    minValue: 0,
    maxValue: 1,
    integerExpected: true,
    expectedIntervalSeconds: 60,
    description: 'Binary dependency health probe status (0=unhealthy, 1=healthy).',
  },
];

export function buildDefaultTelemetryConfig(
  overrides: Partial<TelemetryRegistryConfig> = {},
): TelemetryRegistryConfig {
  return {
    services: DEFAULT_TELEMETRY_SERVICES,
    metrics: DEFAULT_TELEMETRY_METRICS,
    requiredSourceFields: ['sourceSystem', 'collectorId'],
    recommendedSourceFields: ['environment', 'ingestionChannel'],
    futureToleranceSeconds: 60,
    maxRecordAgeDays: 30,
    potentialDuplicateWindowSeconds: 5,
    discardPotentialDuplicates: false,
    intervalToleranceRatio: 1.5,
    scoreWeights: { ...DEFAULT_SCORE_WEIGHTS },
    criticalRejectionRateThreshold: 0.15,
    criticalScoreCap: 69,
    ...overrides,
  };
}

export function loadSampleTelemetryFixture(): { batchId: string; records: unknown[] } {
  const filePath = path.join(__dirname, 'sample-telemetry.json');
  return loadTelemetryFixtureFile(filePath);
}

/** Deterministic clean telemetry batch used in scoring/baseline tests. */
export function buildCleanTelemetryBatch(): unknown[] {
  return [
    {
      eventId: 'clean-001',
      serviceId: 'compliance-audit-ingest',
      metricName: 'audit.events_ingested',
      value: 1000,
      unit: 'count',
      timestamp: '2026-12-22T12:00:00.000Z',
      source: {
        sourceSystem: 'stellar-compliance-app',
        collectorId: 'collector-audit-01',
        environment: 'staging',
        ingestionChannel: 'grpc',
      },
    },
    {
      eventId: 'clean-002',
      serviceId: 'compliance-audit-ingest',
      metricName: 'audit.events_ingested',
      value: 1020,
      unit: 'count',
      timestamp: '2026-12-22T12:01:00.000Z',
      source: {
        sourceSystem: 'stellar-compliance-app',
        collectorId: 'collector-audit-01',
        environment: 'staging',
        ingestionChannel: 'grpc',
      },
    },
    {
      eventId: 'clean-003',
      serviceId: 'compliance-evidence-api',
      metricName: 'request.latency_p50_ms',
      value: 110,
      unit: 'ms',
      timestamp: '2026-12-22T12:00:00.000Z',
      source: {
        sourceSystem: 'stellar-compliance-app',
        collectorId: 'collector-api-01',
        environment: 'staging',
        ingestionChannel: 'http',
      },
    },
    {
      eventId: 'clean-004',
      serviceId: 'compliance-evidence-api',
      metricName: 'request.latency_p50_ms',
      value: 115,
      unit: 'ms',
      timestamp: '2026-12-22T12:01:00.000Z',
      source: {
        sourceSystem: 'stellar-compliance-app',
        collectorId: 'collector-api-01',
        environment: 'staging',
        ingestionChannel: 'http',
      },
    },
  ];
}