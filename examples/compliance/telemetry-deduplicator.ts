/**
 * Deterministic duplicate detection across single and repeated batches:
 * detects exact duplicates, repeated event IDs, conflicting measurements with
 * shared IDs or keys, potential duplicates with nearby timestamps, and repeated
 * ingestion of identical batches (ISSUE-553).
 */
import {
  DataQualityFinding,
  DeduplicationResult,
  DiscardedDuplicateRecord,
  MeasurementRecord,
} from './telemetry-types';

export interface DeduplicationState {
  seenBatchIds: Set<string>;
  byFingerprint: Map<string, MeasurementRecord>;
  byEventId: Map<string, MeasurementRecord>;
  bySeriesTimestamp: Map<string, MeasurementRecord>;
  bySeriesValue: Map<string, MeasurementRecord[]>;
}

export function createDeduplicationState(): DeduplicationState {
  return {
    seenBatchIds: new Set<string>(),
    byFingerprint: new Map<string, MeasurementRecord>(),
    byEventId: new Map<string, MeasurementRecord>(),
    bySeriesTimestamp: new Map<string, MeasurementRecord>(),
    bySeriesValue: new Map<string, MeasurementRecord[]>(),
  };
}

function diffFields(a: MeasurementRecord, b: MeasurementRecord): string[] {
  const diffs: string[] = [];
  if (a.serviceId !== b.serviceId) diffs.push('serviceId');
  if (a.metricName !== b.metricName) diffs.push('metricName');
  if (a.timestampUtc !== b.timestampUtc) diffs.push('timestampUtc');
  if (a.value !== b.value) diffs.push('value');
  if (a.unit !== b.unit) diffs.push('unit');
  if (a.eventId !== b.eventId) diffs.push('eventId');
  return diffs;
}

export interface DeduplicateOptions {
  batchId: string;
  potentialDuplicateWindowSeconds: number;
  discardPotentialDuplicates: boolean;
  state?: DeduplicationState;
}

/**
 * Deduplicates normalized valid telemetry records deterministically, recording
 * explanations and matched IDs for every discarded or flagged record.
 */
export function deduplicateTelemetryRecords(
  records: readonly MeasurementRecord[],
  options: DeduplicateOptions,
): DeduplicationResult {
  const state = options.state ?? createDeduplicationState();
  const uniqueRecords: MeasurementRecord[] = [];
  const duplicateRecords: DiscardedDuplicateRecord[] = [];
  const potentialDuplicates: DiscardedDuplicateRecord[] = [];
  const findings: DataQualityFinding[] = [];

  let exactCount = 0;
  let repeatedEventIdCount = 0;
  let conflictingCount = 0;
  let potentialCount = 0;
  let repeatedBatchCount = 0;

  const isRepeatedBatch = state.seenBatchIds.has(options.batchId);
  if (isRepeatedBatch) {
    for (const rec of records) {
      repeatedBatchCount += 1;
      const existing = state.byFingerprint.get(rec.fingerprint) ?? state.byEventId.get(rec.eventId);
      duplicateRecords.push({
        recordId: rec.recordId,
        eventId: rec.eventId,
        batchId: options.batchId,
        reason: 'repeated_batch',
        matchedRecordId: existing?.recordId ?? null,
        matchedEventId: existing?.eventId ?? null,
        discarded: true,
        explanation: `Batch "${options.batchId}" was already ingested; record discarded deterministically.`,
        differingFields: [],
        originalRecord: rec.originalRecord,
      });
    }
    if (records.length > 0) {
      findings.push({
        findingId: `dup-batch-${options.batchId}`,
        code: 'repeated_batch_ingestion',
        dimension: 'uniqueness',
        severity: 'warning',
        message: `Batch "${options.batchId}" was re-ingested (${records.length} record(s) skipped).`,
        recommendedAction: 'Ensure ingestion pipeline tracks processed batch IDs idempotently.',
      });
    }
    return {
      uniqueRecords,
      duplicateRecords,
      potentialDuplicates,
      findings,
      exactCount,
      repeatedEventIdCount,
      conflictingCount,
      potentialCount,
      repeatedBatchCount,
    };
  }

  // Deterministic order by arrivalIndex.
  const ordered = [...records].sort((a, b) => a.arrivalIndex - b.arrivalIndex);

  for (const rec of ordered) {
    // 1. Exact duplicate by canonical SHA-256 fingerprint.
    const exactMatch = state.byFingerprint.get(rec.fingerprint);
    if (exactMatch) {
      exactCount += 1;
      duplicateRecords.push({
        recordId: rec.recordId,
        eventId: rec.eventId,
        batchId: options.batchId,
        reason: 'exact_duplicate',
        matchedRecordId: exactMatch.recordId,
        matchedEventId: exactMatch.eventId,
        discarded: true,
        explanation: `Exact duplicate of "${exactMatch.recordId}" (identical SHA-256 fingerprint).`,
        differingFields: [],
        originalRecord: rec.originalRecord,
      });
      findings.push({
        findingId: `dup-exact-${rec.recordId}`,
        code: 'exact_duplicate_record',
        dimension: 'uniqueness',
        severity: 'warning',
        recordId: rec.recordId,
        eventId: rec.eventId,
        serviceId: rec.serviceId,
        metricName: rec.metricName,
        message: `Record "${rec.recordId}" (${rec.eventId}) duplicates "${exactMatch.recordId}" identically.`,
        recommendedAction: 'Deduplicate retries at the telemetry collector or producer.',
      });
      continue;
    }

    // 2. Repeated or conflicting eventId.
    const idMatch = state.byEventId.get(rec.eventId);
    if (idMatch) {
      const diffs = diffFields(idMatch, rec);
      if (diffs.length === 0) {
        repeatedEventIdCount += 1;
        duplicateRecords.push({
          recordId: rec.recordId,
          eventId: rec.eventId,
          batchId: options.batchId,
          reason: 'repeated_event_id',
          matchedRecordId: idMatch.recordId,
          matchedEventId: idMatch.eventId,
          discarded: true,
          explanation: `Repeated eventId "${rec.eventId}" matching "${idMatch.recordId}".`,
          differingFields: [],
          originalRecord: rec.originalRecord,
        });
        findings.push({
          findingId: `dup-id-${rec.recordId}`,
          code: 'repeated_event_id',
          dimension: 'uniqueness',
          severity: 'warning',
          recordId: rec.recordId,
          eventId: rec.eventId,
          serviceId: rec.serviceId,
          metricName: rec.metricName,
          message: `Event ID "${rec.eventId}" was repeated (matches "${idMatch.recordId}").`,
          recommendedAction: 'Confirm event ID generation uniqueness in emitting service.',
        });
      } else {
        conflictingCount += 1;
        duplicateRecords.push({
          recordId: rec.recordId,
          eventId: rec.eventId,
          batchId: options.batchId,
          reason: 'conflicting_duplicate',
          matchedRecordId: idMatch.recordId,
          matchedEventId: idMatch.eventId,
          discarded: true,
          explanation:
            `Conflicting measurement shares eventId "${rec.eventId}" with "${idMatch.recordId}" ` +
            `(differs on: ${diffs.join(', ')}).`,
          differingFields: diffs,
          originalRecord: rec.originalRecord,
        });
        findings.push({
          findingId: `dup-conflict-${rec.recordId}`,
          code: 'conflicting_duplicate_measurement',
          dimension: 'uniqueness',
          severity: 'critical',
          recordId: rec.recordId,
          eventId: rec.eventId,
          serviceId: rec.serviceId,
          metricName: rec.metricName,
          message:
            `Conflicting record for eventId "${rec.eventId}" differs from "${idMatch.recordId}" ` +
            `on field(s): ${diffs.join(', ')}.`,
          recommendedAction: 'Investigate colliding event IDs or retroactive payload mutation immediately.',
        });
      }
      continue;
    }

    // 3. Same (serviceId, metricName, timestampUtc) with different value/unit.
    const seriesTsKey = `${rec.serviceId}::${rec.metricName}::${rec.timestampUtc}`;
    const seriesTsMatch = state.bySeriesTimestamp.get(seriesTsKey);
    if (seriesTsMatch) {
      const diffs = diffFields(seriesTsMatch, rec);
      if (diffs.includes('value') || diffs.includes('unit')) {
        conflictingCount += 1;
        duplicateRecords.push({
          recordId: rec.recordId,
          eventId: rec.eventId,
          batchId: options.batchId,
          reason: 'conflicting_duplicate',
          matchedRecordId: seriesTsMatch.recordId,
          matchedEventId: seriesTsMatch.eventId,
          discarded: true,
          explanation:
            `Conflicting measurement at identical (service, metric, timestamp) as "${seriesTsMatch.recordId}" ` +
            `(differs on: ${diffs.join(', ')}).`,
          differingFields: diffs,
          originalRecord: rec.originalRecord,
        });
        findings.push({
          findingId: `dup-keyconflict-${rec.recordId}`,
          code: 'conflicting_duplicate_measurement',
          dimension: 'uniqueness',
          severity: 'critical',
          recordId: rec.recordId,
          eventId: rec.eventId,
          serviceId: rec.serviceId,
          metricName: rec.metricName,
          message:
            `Conflicting value (${rec.value} vs ${seriesTsMatch.value} ${rec.unit}) for ` +
            `${rec.serviceId}/${rec.metricName} at ${rec.timestampUtc}.`,
          recommendedAction: 'Audit concurrent emitters writing contradictory samples for the same instant.',
        });
        continue;
      }
    }

    // 4. Potential duplicate: same (serviceId, metricName, value, unit) within small time window.
    const seriesValKey = `${rec.serviceId}::${rec.metricName}::${rec.value}::${rec.unit}`;
    const priorSameVal = state.bySeriesValue.get(seriesValKey) ?? [];
    const windowMs = options.potentialDuplicateWindowSeconds * 1000;
    const nearMatch = priorSameVal.find(
      (p) => p.timestampUtc !== rec.timestampUtc && Math.abs(rec.timestampMs - p.timestampMs) <= windowMs,
    );

    if (nearMatch) {
      potentialCount += 1;
      const entry: DiscardedDuplicateRecord = {
        recordId: rec.recordId,
        eventId: rec.eventId,
        batchId: options.batchId,
        reason: 'potential_duplicate',
        matchedRecordId: nearMatch.recordId,
        matchedEventId: nearMatch.eventId,
        discarded: options.discardPotentialDuplicates,
        explanation:
          `Potential duplicate of "${nearMatch.recordId}" (${nearMatch.eventId}) within ` +
          `${options.potentialDuplicateWindowSeconds}s with identical service, metric, value, and unit.`,
        differingFields: ['eventId', 'timestampUtc'],
        originalRecord: rec.originalRecord,
      };
      potentialDuplicates.push(entry);
      findings.push({
        findingId: `dup-pot-${rec.recordId}`,
        code: 'potential_duplicate_different_timestamp',
        dimension: 'uniqueness',
        severity: 'warning',
        recordId: rec.recordId,
        eventId: rec.eventId,
        serviceId: rec.serviceId,
        metricName: rec.metricName,
        message:
          `Record "${rec.recordId}" mirrors "${nearMatch.recordId}" within ` +
          `${Math.round(Math.abs(rec.timestampMs - nearMatch.timestampMs) / 1000)}s.`,
        recommendedAction: 'Review whether emitting retry regenerated eventId and timestamp.',
      });

      if (options.discardPotentialDuplicates) {
        duplicateRecords.push(entry);
        continue;
      }

      // Preserve record for auditability, flagged as suspicious.
      const flagged: MeasurementRecord = {
        ...rec,
        qualityFlag: rec.qualityFlag === 'clean' ? 'suspicious' : rec.qualityFlag,
      };
      state.byFingerprint.set(flagged.fingerprint, flagged);
      state.byEventId.set(flagged.eventId, flagged);
      state.bySeriesTimestamp.set(seriesTsKey, flagged);
      state.bySeriesValue.set(seriesValKey, [...priorSameVal, flagged]);
      uniqueRecords.push(flagged);
      continue;
    }

    state.byFingerprint.set(rec.fingerprint, rec);
    state.byEventId.set(rec.eventId, rec);
    state.bySeriesTimestamp.set(seriesTsKey, rec);
    state.bySeriesValue.set(seriesValKey, [...priorSameVal, rec]);
    uniqueRecords.push(rec);
  }

  state.seenBatchIds.add(options.batchId);

  return {
    uniqueRecords,
    duplicateRecords,
    potentialDuplicates,
    findings,
    exactCount,
    repeatedEventIdCount,
    conflictingCount,
    potentialCount,
    repeatedBatchCount,
  };
}