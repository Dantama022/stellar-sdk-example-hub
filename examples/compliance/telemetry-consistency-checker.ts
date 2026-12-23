/**
 * Performs cross-record telemetry consistency checks without modifying
 * suspicious values: missing intervals, timestamp ordering anomalies,
 * inconsistent raw units per metric, unexplained service ID changes,
 * and contradictory related measurements (ISSUE-553).
 */
import {
  ConsistencyCheckResult,
  DataQualityFinding,
  MeasurementRecord,
  MetricDefinition,
  MissingIntervalRecord,
  roundTelemetryNumber,
} from './telemetry-types';

export interface ConsistencyCheckOptions {
  metrics: readonly MetricDefinition[];
  intervalToleranceRatio: number;
}

/**
 * Evaluates cross-record consistency over accepted unique telemetry records.
 */
export function checkTelemetryConsistency(
  records: readonly MeasurementRecord[],
  options: ConsistencyCheckOptions,
): ConsistencyCheckResult {
  const metricMap = new Map(options.metrics.map((m) => [m.metricName, m]));
  const missingIntervals: MissingIntervalRecord[] = [];
  const inconsistentUnitMetrics: string[] = [];
  const serviceIdChanges: ConsistencyCheckResult['serviceIdChanges'] = [];
  const findings: DataQualityFinding[] = [];
  let outOfOrderCount = 0;
  let contradictionCount = 0;

  // Group records by (serviceId, metricName).
  const bySeries = new Map<string, MeasurementRecord[]>();
  const rawUnitsByMetric = new Map<string, Set<string>>();
  const byCollectorMetric = new Map<
    string,
    { collectorId: string; metricName: string; rawIds: Set<string>; canonicalIds: Set<string> }
  >();

  for (const rec of records) {
    const seriesKey = `${rec.serviceId}::${rec.metricName}`;
    const list = bySeries.get(seriesKey) ?? [];
    list.push(rec);
    bySeries.set(seriesKey, list);

    const units = rawUnitsByMetric.get(rec.metricName) ?? new Set<string>();
    units.add(String(rec.normalizedRawUnit));
    rawUnitsByMetric.set(rec.metricName, units);

    if (rec.source.collectorId) {
      const colKey = `${rec.source.collectorId}::${rec.metricName}`;
      const entry = byCollectorMetric.get(colKey) ?? {
        collectorId: rec.source.collectorId,
        metricName: rec.metricName,
        rawIds: new Set<string>(),
        canonicalIds: new Set<string>(),
      };
      entry.rawIds.add(rec.rawServiceId);
      entry.canonicalIds.add(rec.serviceId);
      byCollectorMetric.set(colKey, entry);
    }
  }

  // 1. Missing measurement intervals & 2. Out-of-order timestamps per series.
  for (const key of [...bySeries.keys()].sort()) {
    const list = bySeries.get(key)!;
    const [serviceId, metricName] = key.split('::');
    const metricDef = metricMap.get(metricName);
    const expectedIntervalSec = metricDef?.expectedIntervalSeconds ?? 60;
    const gapThresholdSec = expectedIntervalSec * options.intervalToleranceRatio;

    // Out-of-order check using input arrival sequence.
    const byArrival = [...list].sort((a, b) => a.arrivalIndex - b.arrivalIndex);
    let maxSeenMs = -Infinity;
    for (const rec of byArrival) {
      if (rec.timestampMs < maxSeenMs) {
        outOfOrderCount += 1;
        findings.push({
          findingId: `con-order-${rec.recordId}`,
          code: 'out_of_order_timestamp',
          dimension: 'timestamp_reliability',
          severity: 'warning',
          recordId: rec.recordId,
          eventId: rec.eventId,
          serviceId,
          metricName,
          message: `Record "${rec.recordId}" arrived with timestamp ${rec.timestampUtc}, earlier than prior sample in the same series.`,
          recommendedAction: 'Buffer and sort records by event timestamp before downstream aggregation.',
        });
      } else {
        maxSeenMs = rec.timestampMs;
      }
    }

    // Missing interval check using chronological order.
    const byTime = [...list].sort((a, b) => a.timestampMs - b.timestampMs);
    for (let i = 1; i < byTime.length; i += 1) {
      const prev = byTime[i - 1];
      const curr = byTime[i];
      const gapSeconds = roundTelemetryNumber((curr.timestampMs - prev.timestampMs) / 1000);
      if (gapSeconds > gapThresholdSec) {
        const estimatedMissedSamples = Math.max(
          1,
          Math.floor(gapSeconds / expectedIntervalSec) - 1,
        );
        missingIntervals.push({
          serviceId,
          metricName,
          previousTimestampUtc: prev.timestampUtc,
          nextTimestampUtc: curr.timestampUtc,
          expectedIntervalSeconds: expectedIntervalSec,
          gapSeconds,
          estimatedMissedSamples,
        });
        findings.push({
          findingId: `con-gap-${serviceId}-${metricName}-${i}`,
          code: 'missing_measurement_interval',
          dimension: 'timestamp_reliability',
          severity: 'warning',
          serviceId,
          metricName,
          message:
            `Gap of ${gapSeconds}s (${estimatedMissedSamples} missed interval(s)) between ` +
            `${prev.timestampUtc} and ${curr.timestampUtc} (expected every ${expectedIntervalSec}s).`,
          recommendedAction: 'Inspect collector uptime or scrape failures across the missing interval.',
        });
      }
    }
  }

  // 3. Inconsistent raw units for the same metric.
  for (const metricName of [...rawUnitsByMetric.keys()].sort()) {
    const units = [...rawUnitsByMetric.get(metricName)!].sort();
    if (units.length > 1) {
      inconsistentUnitMetrics.push(metricName);
      findings.push({
        findingId: `con-unit-${metricName}`,
        code: 'inconsistent_raw_unit',
        dimension: 'consistency',
        severity: 'warning',
        metricName,
        message:
          `Metric "${metricName}" arrived with mixed raw units: ${units.join(', ')} ` +
          '(normalized consistently with transformation records).',
        recommendedAction: 'Standardize upstream emitters to send a single canonical unit per metric.',
      });
    }
  }

  // 4. Unexplained service identifier changes from the same collector/metric stream.
  for (const colKey of [...byCollectorMetric.keys()].sort()) {
    const entry = byCollectorMetric.get(colKey)!;
    if (entry.rawIds.size > 1 || entry.canonicalIds.size > 1) {
      const rawList = [...entry.rawIds].sort();
      const canonList = [...entry.canonicalIds].sort();
      serviceIdChanges.push({
        collectorId: entry.collectorId,
        metricName: entry.metricName,
        observedRawServiceIds: rawList,
        observedCanonicalServiceIds: canonList,
      });
      findings.push({
        findingId: `con-svc-${entry.collectorId}-${entry.metricName}`,
        code: 'unexplained_service_id_change',
        dimension: 'consistency',
        severity: entry.canonicalIds.size > 1 ? 'error' : 'warning',
        metricName: entry.metricName,
        message:
          `Collector "${entry.collectorId}" emitted inconsistent service IDs for ` +
          `"${entry.metricName}": raw=[${rawList.join(', ')}], canonical=[${canonList.join(', ')}].`,
        recommendedAction: 'Pin a single canonical serviceId per collector/metric emitter.',
      });
    }
  }

  // 5. Related measurement contradictions bucketed by minute.
  const bucketByService = new Map<string, Map<string, MeasurementRecord>>();
  const bucketCrossService = new Map<string, MeasurementRecord[]>();

  for (const rec of records) {
    const minuteBucket = String(Math.floor(rec.timestampMs / 60000));
    const svcBucketKey = `${rec.serviceId}::${minuteBucket}`;
    const map = bucketByService.get(svcBucketKey) ?? new Map<string, MeasurementRecord>();
    map.set(rec.metricName, rec);
    bucketByService.set(svcBucketKey, map);

    const cross = bucketCrossService.get(minuteBucket) ?? [];
    cross.push(rec);
    bucketCrossService.set(minuteBucket, cross);
  }

  for (const key of [...bucketByService.keys()].sort()) {
    const map = bucketByService.get(key)!;
    const serviceId = key.split('::')[0];

    const ingested = map.get('audit.events_ingested');
    const failed = map.get('audit.events_failed');
    if (ingested && failed && failed.value > ingested.value) {
      contradictionCount += 1;
      findings.push({
        findingId: `con-failgt-${failed.recordId}`,
        code: 'contradictory_measurement',
        dimension: 'consistency',
        severity: 'critical',
        recordId: failed.recordId,
        eventId: failed.eventId,
        serviceId,
        metricName: failed.metricName,
        message:
          `audit.events_failed (${failed.value}) exceeds audit.events_ingested (${ingested.value}) ` +
          `for "${serviceId}" in the same minute window.`,
        recommendedAction: 'Audit ingestion/failure counter definitions; do not alter raw values silently.',
      });
    }

    const p50 = map.get('request.latency_p50_ms');
    const p99 = map.get('request.latency_p99_ms');
    if (p50 && p99 && p99.value < p50.value) {
      contradictionCount += 1;
      findings.push({
        findingId: `con-p99-${p99.recordId}`,
        code: 'contradictory_measurement',
        dimension: 'consistency',
        severity: 'critical',
        recordId: p99.recordId,
        eventId: p99.eventId,
        serviceId,
        metricName: p99.metricName,
        message:
          `request.latency_p99_ms (${p99.value}ms) is lower than request.latency_p50_ms ` +
          `(${p50.value}ms) for "${serviceId}" in the same minute window.`,
        recommendedAction: 'Verify histogram/percentile aggregation window alignment.',
      });
    }

    const depth = map.get('queue.depth');
    const age = map.get('queue.oldest_item_age_ms');
    if (depth && age && depth.value === 0 && age.value > 0) {
      contradictionCount += 1;
      findings.push({
        findingId: `con-qage-${age.recordId}`,
        code: 'contradictory_measurement',
        dimension: 'consistency',
        severity: 'critical',
        recordId: age.recordId,
        eventId: age.eventId,
        serviceId,
        metricName: age.metricName,
        message:
          `queue.oldest_item_age_ms is ${age.value}ms while queue.depth is 0 for "${serviceId}".`,
        recommendedAction: 'Reset stale age gauge when queue empties and verify scrape atomicity.',
      });
    }
  }

  for (const bucket of [...bucketCrossService.keys()].sort()) {
    const group = bucketCrossService.get(bucket)!;
    const downDeps = group.filter((r) => r.metricName === 'dependency.health' && r.value === 0);
    const fullAvail = group.filter((r) => r.metricName === 'service.availability' && r.value === 100);
    if (downDeps.length > 0 && fullAvail.length > 0) {
      for (const avail of fullAvail) {
        findings.push({
          findingId: `con-depavail-${avail.recordId}`,
          code: 'suspicious_related_value',
          dimension: 'consistency',
          severity: 'warning',
          recordId: avail.recordId,
          eventId: avail.eventId,
          serviceId: avail.serviceId,
          metricName: avail.metricName,
          message:
            `"${avail.serviceId}" reports 100% availability while dependency ` +
            `"${downDeps.map((d) => d.serviceId).join(', ')}" reports health=0.`,
          recommendedAction: 'Confirm whether fallback/caching preserved availability or probe is stale.',
        });
      }
    }
  }

  return {
    missingIntervals,
    outOfOrderCount,
    inconsistentUnitMetrics,
    serviceIdChanges,
    contradictionCount,
    findings,
  };
}