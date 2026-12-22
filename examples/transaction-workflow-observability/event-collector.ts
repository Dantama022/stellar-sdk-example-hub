import { classifyError, safeErrorRef } from './error-classifier';
import { NormalizedEvent, RawLifecycleEvent, WORKFLOW_STAGES } from './types';

export interface CollectorOptions {
  /** Drop events older than this (relative to `now`). Default 7 days. */
  retentionMs?: number;
  /** Hard cap on retained events; oldest are dropped first. Default 50,000. */
  maxEvents?: number;
  now?: () => number;
}

export interface RecordResult {
  accepted: boolean;
  reason?: 'duplicate' | 'invalid_event';
}

const STATUSES = ['started', 'completed', 'failed', 'retry', 'recovered'];

export function parseTimestamp(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string') {
    const t = Date.parse(value);
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

/**
 * Collects and normalizes lifecycle events. It only READS fields from the input
 * (never keeps the raw object), so keys, envelopes and payloads cannot leak in.
 * It has no dependency on transaction building, signing or submission.
 */
export class EventCollector {
  private events: NormalizedEvent[] = [];
  private readonly keys = new Set<string>();
  private readonly retentionMs: number;
  private readonly maxEvents: number;
  private readonly now: () => number;

  constructor(options: CollectorOptions = {}) {
    this.retentionMs = options.retentionMs ?? 7 * 24 * 3600 * 1000;
    this.maxEvents = options.maxEvents ?? 50_000;
    this.now = options.now ?? Date.now;
  }

  record(raw: RawLifecycleEvent): RecordResult {
    if (
      !raw ||
      typeof raw.workflowId !== 'string' ||
      !raw.workflowId ||
      !WORKFLOW_STAGES.includes(raw.stage) ||
      !STATUSES.includes(raw.status)
    ) {
      return { accepted: false, reason: 'invalid_event' };
    }
    const attempt =
      Number.isInteger(raw.attempt) && (raw.attempt as number) >= 0 ? (raw.attempt as number) : 0;
    // Duplicates: same workflow, stage, status and attempt. Retries/recoveries carry their attempt number.
    const key = `${raw.workflowId}|${raw.stage}|${raw.status}|${attempt}`;
    if (this.keys.has(key)) return { accepted: false, reason: 'duplicate' };

    const failed = raw.status === 'failed';
    const event: NormalizedEvent = {
      key,
      workflowId: raw.workflowId,
      stage: raw.stage,
      status: raw.status,
      attempt,
      workflowType:
        typeof raw.workflowType === 'string' && raw.workflowType
          ? raw.workflowType.slice(0, 40)
          : 'default',
      timeMs: parseTimestamp(raw.timestamp),
      ...(failed
        ? {
            errorCategory: classifyError(raw.stage, raw.errorCode, raw.errorMessage),
            errorRef: safeErrorRef(raw.errorCode, raw.errorMessage),
          }
        : {}),
    };
    this.keys.add(key);
    this.events.push(event);
    this.prune();
    return { accepted: true };
  }

  /** Normalized copies of retained events. */
  getEvents(): NormalizedEvent[] {
    return this.events.map((e) => ({ ...e }));
  }

  prune(): void {
    const cutoff = this.now() - this.retentionMs;
    let kept = this.events.filter((e) => e.timeMs === undefined || e.timeMs >= cutoff);
    if (kept.length > this.maxEvents) kept = kept.slice(kept.length - this.maxEvents);
    if (kept.length !== this.events.length) {
      this.events = kept;
      this.keys.clear();
      kept.forEach((e) => this.keys.add(e.key));
    }
  }
}
