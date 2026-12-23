/**
 * Reconstructs chronological incident timelines from correlated anomaly
 * findings, baseline/evaluation observations, service-health transitions, and
 * subsequent recovery observations while preserving all source references
 * (ISSUE-554).
 */
import {
  ANOMALY_SEVERITY_RANK,
  AnomalyFinding,
  BaselineMeasurement,
  IncidentCandidate,
  IncidentTimeline,
  IncidentTimelineEntry,
  TelemetryObservation,
  TimelineEntryType,
  parseAnomalyTimestampMs,
} from './anomaly-types';

const ENTRY_TYPE_ORDER: Record<TimelineEntryType, number> = {
  service_health_change: 0,
  observation: 1,
  anomaly_detected: 2,
  recovery_observation: 3,
};

export interface BuildTimelineOptions {
  /** Extra context window (seconds) before/after candidate span. Default: 120. */
  bufferSeconds?: number;
}

function isObservationRecovered(
  obs: TelemetryObservation,
  baseline: BaselineMeasurement | undefined,
): boolean {
  if (obs.metricName === 'dependency.health') {
    return obs.value === 1;
  }
  if (obs.metricName === 'service.availability') {
    return obs.value >= 99;
  }
  if (obs.metricName === 'evidence.retrieval_success_rate') {
    return obs.value >= 99;
  }
  if (baseline?.sufficient && baseline.mean !== null && baseline.stdDev !== null) {
    const tolerance = Math.max(Math.abs(baseline.mean) * 0.25, baseline.stdDev * 3, 1);
    return Math.abs(obs.value - baseline.mean) <= tolerance;
  }
  return false;
}

export function buildIncidentTimeline(
  candidate: IncidentCandidate,
  allFindings: readonly AnomalyFinding[],
  allObservations: readonly TelemetryObservation[],
  baselines: readonly BaselineMeasurement[],
  options: BuildTimelineOptions = {},
): IncidentTimeline {
  const bufferMs = (options.bufferSeconds ?? 120) * 1000;
  const startMs = parseAnomalyTimestampMs(candidate.windowStartUtc) - bufferMs;
  const endMs = parseAnomalyTimestampMs(candidate.windowEndUtc) + bufferMs;

  const candidateFindings = allFindings
    .filter((f) => candidate.findingIds.includes(f.findingId))
    .sort((a, b) => a.timestampMs - b.timestampMs || a.findingId.localeCompare(b.findingId));

  const baselineMap = new Map<string, BaselineMeasurement>(
    baselines.map((b) => [`${b.serviceId}::${b.metricName}`, b]),
  );

  const affectedServiceSet = new Set(candidate.affectedServices);
  const affectedSeriesSet = new Set(
    candidateFindings.map((f) => `${f.serviceId}::${f.metricName}`),
  );
  const earliestAnomalyBySeries = new Map<string, number>();
  for (const f of candidateFindings) {
    const key = `${f.serviceId}::${f.metricName}`;
    const existing = earliestAnomalyBySeries.get(key);
    if (existing === undefined || f.timestampMs < existing) {
      earliestAnomalyBySeries.set(key, f.timestampMs);
    }
  }

  const entries: IncidentTimelineEntry[] = [];
  let seq = 1;

  // 1. Add anomaly detection entries.
  for (const f of candidateFindings) {
    entries.push({
      entryId: `tl-${candidate.candidateId}-${String(seq++).padStart(3, '0')}`,
      timestampUtc: f.windowStartUtc,
      timestampMs: f.timestampMs,
      entryType: 'anomaly_detected',
      serviceId: f.serviceId,
      metricName: f.metricName,
      severity: f.severity,
      summary: `[${f.severity}] ${f.summary}`,
      sourceRefs: [...f.sourceRefs, f.findingId],
    });
  }

  // 2. Add health transitions and recovery observations for affected services/series.
  const orderedObs = [...allObservations]
    .filter(
      (obs) =>
        affectedServiceSet.has(obs.serviceId) &&
        obs.timestampMs >= startMs &&
        obs.timestampMs <= endMs,
    )
    .sort((a, b) => a.timestampMs - b.timestampMs || a.observationId.localeCompare(b.observationId));

  const prevBySeries = new Map<string, TelemetryObservation>();
  const recoveryEntryIds: string[] = [];
  const recoveredSeries = new Set<string>();

  for (const obs of orderedObs) {
    const seriesKey = `${obs.serviceId}::${obs.metricName}`;
    const prev = prevBySeries.get(seriesKey);
    prevBySeries.set(seriesKey, obs);

    const earliestAnomMs = earliestAnomalyBySeries.get(seriesKey);
    const baseline = baselineMap.get(seriesKey);

    if (
      (obs.metricName === 'dependency.health' || obs.metricName === 'service.availability') &&
      prev &&
      prev.value !== obs.value
    ) {
      entries.push({
        entryId: `tl-${candidate.candidateId}-${String(seq++).padStart(3, '0')}`,
        timestampUtc: obs.timestampUtc,
        timestampMs: obs.timestampMs,
        entryType: 'service_health_change',
        serviceId: obs.serviceId,
        metricName: obs.metricName,
        summary: `Health transition on ${obs.serviceId}/${obs.metricName}: ${prev.value} -> ${obs.value} ${obs.unit}.`,
        sourceRefs: [prev.sourceRef, obs.sourceRef],
      });
    }

    if (
      affectedSeriesSet.has(seriesKey) &&
      earliestAnomMs !== undefined &&
      obs.timestampMs > earliestAnomMs &&
      !recoveredSeries.has(seriesKey) &&
      isObservationRecovered(obs, baseline)
    ) {
      const entryId = `tl-${candidate.candidateId}-${String(seq++).padStart(3, '0')}`;
      recoveredSeries.add(seriesKey);
      recoveryEntryIds.push(entryId);
      entries.push({
        entryId,
        timestampUtc: obs.timestampUtc,
        timestampMs: obs.timestampMs,
        entryType: 'recovery_observation',
        serviceId: obs.serviceId,
        metricName: obs.metricName,
        summary: `Recovery observation on ${obs.serviceId}/${obs.metricName}: returned to ${obs.value} ${obs.unit}.`,
        sourceRefs: [obs.sourceRef],
      });
    }
  }

  entries.sort(
    (a, b) =>
      a.timestampMs - b.timestampMs ||
      ENTRY_TYPE_ORDER[a.entryType] - ENTRY_TYPE_ORDER[b.entryType] ||
      a.entryId.localeCompare(b.entryId),
  );

  // Possible triggering event: earliest critical/high anomaly or health degradation.
  const triggerCandidates = entries
    .filter(
      (e) =>
        e.entryType === 'anomaly_detected' ||
        (e.entryType === 'service_health_change' && e.summary.includes('-> 0')),
    )
    .sort(
      (a, b) =>
        a.timestampMs - b.timestampMs ||
        (ANOMALY_SEVERITY_RANK[a.severity ?? 'low'] -
          ANOMALY_SEVERITY_RANK[b.severity ?? 'low']) ||
        a.entryId.localeCompare(b.entryId),
    );

  const possibleTrigger = triggerCandidates[0] ?? null;

  return {
    candidateId: candidate.candidateId,
    windowStartUtc: entries[0]?.timestampUtc ?? candidate.windowStartUtc,
    windowEndUtc: entries[entries.length - 1]?.timestampUtc ?? candidate.windowEndUtc,
    possibleTriggerEntryId: possibleTrigger?.entryId ?? null,
    possibleTriggerNote: possibleTrigger
      ? `Earliest notable event was "${possibleTrigger.entryId}" (${possibleTrigger.serviceId}/${possibleTrigger.metricName} at ${possibleTrigger.timestampUtc}); candidate trigger only pending investigation.`
      : null,
    recoveryObserved: recoveryEntryIds.length > 0,
    recoveryEntryIds,
    entries,
  };
}