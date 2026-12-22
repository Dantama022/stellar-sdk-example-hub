import { computeEventHash, expectedPrevHash } from './hash-chain';
import { redactMetadata } from './metadata-redactor';
import { AuditEvent, AuditEventInput } from './types';

const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WORKFLOW_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const TX_HASH = /^[0-9a-fA-F]{64}$/;

export class DuplicateEventError extends Error {
  constructor(eventId: string) {
    super(`Audit event "${eventId}" already exists`);
    this.name = 'DuplicateEventError';
  }
}

export class InvalidEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEventError';
  }
}

function deepFreeze<T extends object>(obj: T): T {
  Object.values(obj).forEach((v) => {
    if (v && typeof v === 'object') deepFreeze(v as object);
  });
  return Object.freeze(obj);
}

/**
 * In-memory append-only log. The public API has no update or delete; stored
 * events are deep-frozen and every read returns a copy.
 *
 * Limitation: "append-only" is enforced by this API only. Anyone who can edit
 * the backing file or process memory can still change it; the hash chain and
 * independently stored checkpoints exist to detect that.
 */
export class AppendOnlyAuditLog {
  private readonly events: AuditEvent[] = [];
  private readonly ids = new Set<string>();

  append(input: AuditEventInput): AuditEvent {
    this.validate(input);
    if (this.ids.has(input.eventId)) throw new DuplicateEventError(input.eventId);

    const previous = this.events[this.events.length - 1];
    const unsigned: Omit<AuditEvent, 'hash'> = {
      eventId: input.eventId,
      sequence: this.events.length,
      workflowId: input.workflowId,
      eventType: input.eventType,
      stage: input.stage,
      outcome: input.outcome,
      timestamp: input.timestamp,
      metadata: redactMetadata(input.metadata),
      ...(input.txHash ? { txHash: input.txHash.toLowerCase() } : {}),
      prevHash: expectedPrevHash(previous),
    };
    const event: AuditEvent = deepFreeze({ ...unsigned, hash: computeEventHash(unsigned) });
    this.events.push(event);
    this.ids.add(event.eventId);
    return clone(event);
  }

  /** Events in append order (copies; mutating them does not affect the log). */
  getAll(): AuditEvent[] {
    return this.events.map(clone);
  }

  getByWorkflow(workflowId: string): AuditEvent[] {
    return this.events.filter((e) => e.workflowId === workflowId).map(clone);
  }

  get length(): number {
    return this.events.length;
  }

  private validate(input: AuditEventInput): void {
    if (!EVENT_ID.test(input.eventId ?? ''))
      throw new InvalidEventError('eventId must match [A-Za-z0-9_-]{1,64}');
    if (!WORKFLOW_ID.test(input.workflowId ?? ''))
      throw new InvalidEventError('workflowId is missing or malformed');
    if (!input.eventType?.trim()) throw new InvalidEventError('eventType is required');
    if (!ISO_UTC.test(input.timestamp ?? '') || Number.isNaN(Date.parse(input.timestamp))) {
      throw new InvalidEventError('timestamp must be an ISO-8601 UTC string');
    }
    if (input.txHash !== undefined && !TX_HASH.test(input.txHash)) {
      throw new InvalidEventError('txHash must be 64 hex characters');
    }
  }
}

function clone(event: AuditEvent): AuditEvent {
  return JSON.parse(JSON.stringify(event)) as AuditEvent;
}
