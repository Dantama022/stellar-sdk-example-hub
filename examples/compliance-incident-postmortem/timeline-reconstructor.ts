import { validateRawTimelineEvent } from './postmortem-model';
import {
  MissingTimelineInterval,
  RawTimelineEvent,
  ReconstructedTimeline,
  ReconstructedTimelineEvent,
} from './types';

export interface ReconstructTimelineOptions {
  /** Threshold above which a gap between consecutive events is flagged as missing interval. */
  maxGapThresholdMs?: number;
}

/**
 * Reconstructs a normalized, deduplicated, chronologically ordered incident
 * timeline from heterogeneous sources while preserving original timestamps,
 * distinguishing occurrence time from ingestion time, and flagging gaps.
 */
export function reconstructTimeline(
  incidentId: string,
  rawEvents: RawTimelineEvent[],
  options: ReconstructTimelineOptions = {},
): ReconstructedTimeline {
  const maxGapMs = options.maxGapThresholdMs ?? 30 * 60 * 1000;
  const seenIds = new Set<string>();
  const duplicateEventIdsRemoved: string[] = [];
  const uniqueRaw: Array<{ raw: RawTimelineEvent; occurredMs: number; arrivalIndex: number }> = [];

  for (let i = 0; i < rawEvents.length; i += 1) {
    const ev = rawEvents[i];
    validateRawTimelineEvent(ev);
    if (seenIds.has(ev.eventId)) {
      duplicateEventIdsRemoved.push(ev.eventId);
      continue;
    }
    seenIds.add(ev.eventId);
    uniqueRaw.push({
      raw: ev,
      occurredMs: Date.parse(ev.occurredAt),
      arrivalIndex: i,
    });
  }

  // Sort chronologically by occurredAt, breaking ties by arrivalIndex
  const sorted = [...uniqueRaw].sort((a, b) =>
    a.occurredMs !== b.occurredMs
      ? a.occurredMs - b.occurredMs
      : a.arrivalIndex - b.arrivalIndex,
  );

  // Count out-of-order arrivals relative to chronological order
  let outOfOrderCount = 0;
  for (let i = 1; i < uniqueRaw.length; i += 1) {
    if (uniqueRaw[i].occurredMs < uniqueRaw[i - 1].occurredMs) {
      outOfOrderCount += 1;
    }
  }

  const events: ReconstructedTimelineEvent[] = sorted.map((item, idx) => {
    const { raw, occurredMs } = item;
    const occurredAtNormalized = new Date(occurredMs).toISOString();
    let ingestedAtNormalized: string | undefined;
    let ingestionLagMs: number | undefined;
    if (raw.ingestedAt) {
      const ingestedMs = Date.parse(raw.ingestedAt);
      ingestedAtNormalized = new Date(ingestedMs).toISOString();
      ingestionLagMs = ingestedMs - occurredMs;
    }

    return {
      sequence: idx,
      eventId: raw.eventId,
      sourceKind: raw.sourceKind,
      sourceRecordId: raw.sourceRecordId,
      occurredAtNormalized,
      originalOccurredAt: raw.occurredAt,
      ingestedAt: ingestedAtNormalized,
      ingestionLagMs,
      actorId: raw.actorId,
      summary: raw.summary,
      workflowId: raw.workflowId,
      workflowComponent: raw.workflowComponent,
      policyId: raw.policyId,
      policyVersion: raw.policyVersion,
      controlId: raw.controlId,
      outcome: raw.outcome,
      evidenceRefs: [...raw.evidenceRefs],
    };
  });

  const missingIntervals: MissingTimelineInterval[] = [];
  for (let i = 1; i < events.length; i += 1) {
    const prev = events[i - 1];
    const curr = events[i];
    const gapMs = Date.parse(curr.occurredAtNormalized) - Date.parse(prev.occurredAtNormalized);
    if (gapMs > maxGapMs) {
      missingIntervals.push({
        afterEventId: prev.eventId,
        beforeEventId: curr.eventId,
        startTimestamp: prev.occurredAtNormalized,
        endTimestamp: curr.occurredAtNormalized,
        gapMs,
        note: `Gap of ${Math.round(gapMs / 60000)} minute(s) exceeds threshold (${Math.round(maxGapMs / 60000)}m); intermediate events may be missing.`,
      });
    }
  }

  const warnings: string[] = [];
  if (events.length === 0) {
    warnings.push('No timeline events available for reconstruction.');
  }
  if (duplicateEventIdsRemoved.length > 0) {
    warnings.push(`Removed ${duplicateEventIdsRemoved.length} duplicate event(s).`);
  }
  if (outOfOrderCount > 0) {
    warnings.push(`Normalized ${outOfOrderCount} out-of-order event arrival(s).`);
  }
  if (missingIntervals.length > 0) {
    warnings.push(`Detected ${missingIntervals.length} missing timeline interval(s).`);
  }

  return {
    incidentId,
    events,
    duplicateEventIdsRemoved,
    outOfOrderCount,
    missingIntervals,
    warnings,
  };
}
