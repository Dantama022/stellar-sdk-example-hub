/**
 * Deterministic synthetic historical and evaluation telemetry fixtures covering:
 * - Normal baselines (10 samples/series)
 * - Insufficient historical baseline (2 samples for compliance-archiver)
 * - Correlated upstream dependency failure (compliance-horizon-adapter -> audit-ingest,
 *   tx-processor, evidence-api, and transitively queue-worker)
 * - Unrelated concurrent latency spike (compliance-report-portal)
 * - Missing telemetry interval (tx-processor failure_rate)
 * - Recovery observations following dependency restoration (ISSUE-554)
 */
import {
  ServiceDependencyEdge,
  TelemetryObservation,
  parseAnomalyTimestampMs,
} from '../anomaly-types';

export interface AnomalyFixtureDataset {
  evaluatedAt: string;
  dependencies: ServiceDependencyEdge[];
  historicalObservations: TelemetryObservation[];
  evaluationObservations: TelemetryObservation[];
}

function obs(
  observationId: string,
  serviceId: string,
  metricName: string,
  value: number,
  unit: string,
  timestampUtc: string,
): TelemetryObservation {
  return {
    observationId,
    eventId: `evt-${observationId}`,
    serviceId,
    metricName,
    value,
    unit,
    timestampUtc,
    timestampMs: parseAnomalyTimestampMs(timestampUtc),
    collectorId: `col-${serviceId}`,
    sourceRef: `fixture:${observationId}`,
  };
}

function buildMinuteSeries(
  prefix: string,
  serviceId: string,
  metricName: string,
  unit: string,
  startIso: string,
  values: readonly number[],
): TelemetryObservation[] {
  const startMs = parseAnomalyTimestampMs(startIso);
  return values.map((val, i) =>
    obs(
      `${prefix}-${String(i + 1).padStart(2, '0')}`,
      serviceId,
      metricName,
      val,
      unit,
      new Date(startMs + i * 60_000).toISOString(),
    ),
  );
}

export function createAnomalyFixtures(): AnomalyFixtureDataset {
  const baseStart = '2026-12-22T11:50:00.000Z';

  const dependencies: ServiceDependencyEdge[] = [
    {
      fromServiceId: 'compliance-audit-ingest',
      toServiceId: 'compliance-horizon-adapter',
      dependencyType: 'required',
      description: 'Ingest fetches transaction envelopes via Horizon adapter.',
    },
    {
      fromServiceId: 'compliance-tx-processor',
      toServiceId: 'compliance-horizon-adapter',
      dependencyType: 'required',
      description: 'Processor validates ledger metadata via Horizon adapter.',
    },
    {
      fromServiceId: 'compliance-evidence-api',
      toServiceId: 'compliance-horizon-adapter',
      dependencyType: 'required',
      description: 'Evidence API verifies upstream transaction refs via Horizon adapter.',
    },
    {
      fromServiceId: 'compliance-queue-worker',
      toServiceId: 'compliance-audit-ingest',
      dependencyType: 'required',
      description: 'Queue worker drains events emitted by audit-ingest.',
    },
  ];

  const historicalObservations: TelemetryObservation[] = [
    ...buildMinuteSeries(
      'h-dep',
      'compliance-horizon-adapter',
      'dependency.health',
      'status',
      baseStart,
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    ),
    ...buildMinuteSeries(
      'h-delay',
      'compliance-audit-ingest',
      'audit.processing_delay_ms',
      'ms',
      baseStart,
      [115, 122, 118, 125, 120, 117, 123, 119, 121, 120],
    ),
    ...buildMinuteSeries(
      'h-lat',
      'compliance-evidence-api',
      'request.latency_p99_ms',
      'ms',
      baseStart,
      [235, 242, 238, 245, 240, 237, 243, 239, 241, 240],
    ),
    ...buildMinuteSeries(
      'h-ret',
      'compliance-evidence-api',
      'evidence.retrieval_success_rate',
      'percent',
      baseStart,
      [99.8, 99.9, 99.7, 99.8, 99.9, 99.8, 99.8, 99.9, 99.7, 99.8],
    ),
    ...buildMinuteSeries(
      'h-q',
      'compliance-queue-worker',
      'queue.depth',
      'count',
      baseStart,
      [38, 42, 39, 41, 40, 39, 42, 40, 41, 38],
    ),
    ...buildMinuteSeries(
      'h-fail',
      'compliance-tx-processor',
      'audit.failure_rate',
      'percent',
      baseStart,
      [0.4, 0.5, 0.6, 0.5, 0.4, 0.5, 0.6, 0.5, 0.4, 0.5],
    ),
    ...buildMinuteSeries(
      'h-portal',
      'compliance-report-portal',
      'request.latency_p99_ms',
      'ms',
      baseStart,
      [175, 182, 178, 184, 180, 177, 183, 179, 181, 180],
    ),
    // Deliberately sparse series (2 samples < minSamples=5).
    obs('h-arch-01', 'compliance-archiver', 'request.latency_p99_ms', 310, 'ms', '2026-12-22T11:58:00.000Z'),
    obs('h-arch-02', 'compliance-archiver', 'request.latency_p99_ms', 320, 'ms', '2026-12-22T11:59:00.000Z'),
  ];

  const evaluationObservations: TelemetryObservation[] = [
    // Horizon adapter drops at 12:01 and recovers at 12:05.
    obs('e-dep-01', 'compliance-horizon-adapter', 'dependency.health', 1, 'status', '2026-12-22T12:00:00.000Z'),
    obs('e-dep-02', 'compliance-horizon-adapter', 'dependency.health', 0, 'status', '2026-12-22T12:01:00.000Z'),
    obs('e-dep-03', 'compliance-horizon-adapter', 'dependency.health', 0, 'status', '2026-12-22T12:02:00.000Z'),
    obs('e-dep-04', 'compliance-horizon-adapter', 'dependency.health', 0, 'status', '2026-12-22T12:03:00.000Z'),
    obs('e-dep-05', 'compliance-horizon-adapter', 'dependency.health', 1, 'status', '2026-12-22T12:05:00.000Z'),

    // Downstream audit ingest processing delay spike at 12:02, recovery at 12:06.
    obs('e-delay-01', 'compliance-audit-ingest', 'audit.processing_delay_ms', 122, 'ms', '2026-12-22T12:00:00.000Z'),
    obs('e-delay-02', 'compliance-audit-ingest', 'audit.processing_delay_ms', 2400, 'ms', '2026-12-22T12:02:00.000Z'),
    obs('e-delay-03', 'compliance-audit-ingest', 'audit.processing_delay_ms', 124, 'ms', '2026-12-22T12:06:00.000Z'),

    // Downstream queue worker backlog surge (transitive dependency on Horizon).
    obs('e-q-01', 'compliance-queue-worker', 'queue.depth', 40, 'count', '2026-12-22T12:00:00.000Z'),
    obs('e-q-02', 'compliance-queue-worker', 'queue.depth', 42, 'count', '2026-12-22T12:01:00.000Z'),
    obs('e-q-03', 'compliance-queue-worker', 'queue.depth', 320, 'count', '2026-12-22T12:02:00.000Z'),
    obs('e-q-04', 'compliance-queue-worker', 'queue.depth', 780, 'count', '2026-12-22T12:03:00.000Z'),
    obs('e-q-05', 'compliance-queue-worker', 'queue.depth', 41, 'count', '2026-12-22T12:06:00.000Z'),

    // Evidence API latency spike + retrieval drop at 12:02:30, recovery at 12:06.
    obs('e-lat-01', 'compliance-evidence-api', 'request.latency_p99_ms', 241, 'ms', '2026-12-22T12:00:00.000Z'),
    obs('e-lat-02', 'compliance-evidence-api', 'request.latency_p99_ms', 3800, 'ms', '2026-12-22T12:02:30.000Z'),
    obs('e-lat-03', 'compliance-evidence-api', 'request.latency_p99_ms', 242, 'ms', '2026-12-22T12:06:00.000Z'),

    obs('e-ret-01', 'compliance-evidence-api', 'evidence.retrieval_success_rate', 99.8, 'percent', '2026-12-22T12:00:00.000Z'),
    obs('e-ret-02', 'compliance-evidence-api', 'evidence.retrieval_success_rate', 88.5, 'percent', '2026-12-22T12:02:30.000Z'),
    obs('e-ret-03', 'compliance-evidence-api', 'evidence.retrieval_success_rate', 99.8, 'percent', '2026-12-22T12:06:00.000Z'),

    // TX processor has a missing telemetry interval (12:00 -> 12:03) AND failure rate spike at 12:03.
    obs('e-fail-01', 'compliance-tx-processor', 'audit.failure_rate', 0.5, 'percent', '2026-12-22T12:00:00.000Z'),
    obs('e-fail-02', 'compliance-tx-processor', 'audit.failure_rate', 14.5, 'percent', '2026-12-22T12:03:00.000Z'),
    obs('e-fail-03', 'compliance-tx-processor', 'audit.failure_rate', 0.5, 'percent', '2026-12-22T12:06:00.000Z'),

    // Unrelated service latency spike at nearly the same timestamp (must NOT correlate with Horizon).
    obs('e-portal-01', 'compliance-report-portal', 'request.latency_p99_ms', 180, 'ms', '2026-12-22T12:00:00.000Z'),
    obs('e-portal-02', 'compliance-report-portal', 'request.latency_p99_ms', 1950, 'ms', '2026-12-22T12:02:15.000Z'),
    obs('e-portal-03', 'compliance-report-portal', 'request.latency_p99_ms', 182, 'ms', '2026-12-22T12:06:00.000Z'),
  ];

  return {
    evaluatedAt: '2026-12-22T12:10:00.000Z',
    dependencies,
    historicalObservations,
    evaluationObservations,
  };
}