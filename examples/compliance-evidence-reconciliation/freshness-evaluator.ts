import {
  EvidenceRecord,
  FreshnessAssessment,
  FreshnessResult,
  FreshnessThresholds,
  SourceInventoryEntry,
  UnresponsiveSource,
} from './types';

export const DEFAULT_FRESHNESS_THRESHOLDS: FreshnessThresholds = {
  maxObservationAgeMs: 24 * 60 * 60 * 1000,
  maxRetrievalAgeMs: 24 * 60 * 60 * 1000,
  unresponsiveSourceAfterMs: 6 * 60 * 60 * 1000,
};

export function evaluateFreshness(
  records: EvidenceRecord[],
  inventory: SourceInventoryEntry[],
  thresholds: FreshnessThresholds = DEFAULT_FRESHNESS_THRESHOLDS,
  asOf: string = new Date().toISOString(),
): FreshnessResult {
  const asOfMs = Date.parse(asOf);
  if (!Number.isFinite(asOfMs)) {
    throw new Error('Invalid asOf timestamp for freshness evaluation');
  }

  const assessments: FreshnessAssessment[] = records.map((record) => {
    const categoryThreshold =
      thresholds.categoryOverrides?.[record.category]?.maxObservationAgeMs ??
      thresholds.maxObservationAgeMs;
    const observationAgeMs = asOfMs - Date.parse(record.observedAt);
    const retrievalAgeMs = asOfMs - Date.parse(record.retrievedAt);
    const reasons: string[] = [];

    if (!Number.isFinite(observationAgeMs) || !Number.isFinite(retrievalAgeMs)) {
      return {
        evidenceId: record.evidenceId,
        sourceSystem: record.sourceSystem,
        status: 'unverifiable',
        reasons: ['Invalid observation or retrieval timestamp'],
      };
    }
    if (observationAgeMs > categoryThreshold) {
      reasons.push(
        `Observation is ${observationAgeMs}ms old, exceeding the ${categoryThreshold}ms threshold for ${record.category}`,
      );
    }
    if (retrievalAgeMs > thresholds.maxRetrievalAgeMs) {
      reasons.push(
        `Retrieval is ${retrievalAgeMs}ms old, exceeding the ${thresholds.maxRetrievalAgeMs}ms threshold`,
      );
    }

    return {
      evidenceId: record.evidenceId,
      sourceSystem: record.sourceSystem,
      status: reasons.length > 0 ? 'stale' : 'fresh',
      observationAgeMs,
      retrievalAgeMs,
      reasons,
    };
  });

  const unresponsiveSources: UnresponsiveSource[] = inventory
    .filter((entry) => entry.status === 'unavailable')
    .map((entry) => {
      const lastMs = Date.parse(entry.retrievedAt);
      const silentMs = Number.isFinite(lastMs) ? asOfMs - lastMs : undefined;
      return {
        sourceId: entry.sourceId,
        lastSuccessfulRetrievalAt: entry.retrievedAt,
        reason:
          `Source reported unavailable (${entry.error ?? 'unknown error'})` +
          (silentMs !== undefined && silentMs > thresholds.unresponsiveSourceAfterMs
            ? `; no successful retrieval for ${silentMs}ms (threshold ${thresholds.unresponsiveSourceAfterMs}ms)`
            : ''),
      };
    });

  return {
    assessments,
    staleEvidenceIds: assessments.filter((a) => a.status === 'stale').map((a) => a.evidenceId),
    unresponsiveSources,
  };
}

export function assessmentById(
  result: FreshnessResult,
): Map<string, FreshnessAssessment> {
  return new Map(result.assessments.map((assessment) => [assessment.evidenceId, assessment]));
}
