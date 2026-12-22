import {
  LIFECYCLE_EVENT_TYPES,
  LifecycleModelError,
  validateEvidenceLifecycleRecord,
} from './lifecycle-model';
import {
  EvidenceLifecycleRecord,
  LifecycleEvent,
  LifecycleEventType,
  LifecycleStatus,
  VerificationStatus,
} from './types';

export const ALLOWED_TRANSITIONS: Record<LifecycleStatus, readonly LifecycleStatus[]> = {
  created: ['collected', 'rejected'],
  collected: ['validated', 'updated', 'rejected'],
  validated: ['reviewed', 'updated', 'rejected'],
  reviewed: ['exported', 'updated', 'archived', 'rejected'],
  updated: ['collected', 'validated', 'reviewed', 'rejected'],
  exported: ['updated', 'reviewed', 'archived'],
  archived: [],
  rejected: [],
};

export interface LifecycleTransitionInput {
  eventType: LifecycleEventType;
  occurredAt: string;
  actorId: string;
  details: string;
  sourceReference?: string;
  metadata?: Record<string, unknown>;
}

export function getVerificationStatusFor(
  eventType: LifecycleEventType,
  current: VerificationStatus,
): VerificationStatus {
  switch (eventType) {
    case 'validated':
      return 'validated';
    case 'reviewed':
      return 'reviewed';
    case 'rejected':
      return 'invalid';
    case 'archived':
      return 'archived';
    case 'updated':
    case 'collected':
    case 'created':
    case 'exported':
      return current === 'invalid' ? 'invalid' : 'unverified';
  }
}

export function isTransitionAllowed(from: LifecycleStatus, to: LifecycleStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function applyLifecycleTransition(
  record: EvidenceLifecycleRecord,
  events: LifecycleEvent[],
  input: LifecycleTransitionInput,
): { updatedRecord: EvidenceLifecycleRecord; event: LifecycleEvent } {
  validateEvidenceLifecycleRecord(record);
  if (!LIFECYCLE_EVENT_TYPES.includes(input.eventType)) {
    throw new LifecycleModelError(`Unknown lifecycle event type: ${input.eventType}`);
  }
  if (!input.actorId.trim() || !input.details.trim()) {
    throw new LifecycleModelError('Lifecycle transition requires actorId and details');
  }
  if (!Number.isFinite(Date.parse(input.occurredAt))) {
    throw new LifecycleModelError('Lifecycle transition requires a valid occurredAt timestamp');
  }
  const previousStatus = record.applicationMetadata.lifecycleStatus;
  if (!isTransitionAllowed(previousStatus, input.eventType)) {
    throw new LifecycleModelError(
      `Illegal lifecycle transition from '${previousStatus}' to '${input.eventType}' for ${record.evidenceId}`,
    );
  }
  const recordEvents = events.filter((e) => e.evidenceId === record.evidenceId);
  const lastEvent = recordEvents[recordEvents.length - 1];
  if (lastEvent && Date.parse(input.occurredAt) < Date.parse(lastEvent.occurredAt)) {
    throw new LifecycleModelError(
      `Lifecycle event timestamp precedes prior event ${lastEvent.eventId}`,
    );
  }

  const event: LifecycleEvent = {
    eventId: `life-${record.evidenceId}-${events.length + 1}-${input.eventType}`,
    evidenceId: record.evidenceId,
    eventType: input.eventType,
    occurredAt: input.occurredAt,
    actorId: input.actorId,
    origin: 'application_generated',
    previousStatus,
    newStatus: input.eventType,
    details: input.details,
    sourceReference: input.sourceReference,
    metadata: input.metadata ? JSON.parse(JSON.stringify(input.metadata)) : undefined,
  };

  const updatedRecord: EvidenceLifecycleRecord = {
    ...record,
    relatedAccountRefs: [...record.relatedAccountRefs],
    relatedAssetRefs: [...record.relatedAssetRefs],
    sourceData: { ...record.sourceData, payload: { ...record.sourceData.payload } },
    applicationMetadata: {
      ...record.applicationMetadata,
      lifecycleStatus: input.eventType,
      verificationStatus: getVerificationStatusFor(
        input.eventType,
        record.applicationMetadata.verificationStatus,
      ),
      collectionTimestamp:
        input.eventType === 'collected' ? input.occurredAt : record.applicationMetadata.collectionTimestamp,
      reviewNotes: [...record.applicationMetadata.reviewNotes],
      tags: [...record.applicationMetadata.tags],
    },
  };
  validateEvidenceLifecycleRecord(updatedRecord);
  return { updatedRecord, event };
}

export function applyLifecycleTransitions(
  initialRecord: EvidenceLifecycleRecord,
  transitions: LifecycleTransitionInput[],
): { finalRecord: EvidenceLifecycleRecord; events: LifecycleEvent[] } {
  let current = initialRecord;
  const events: LifecycleEvent[] = [];
  for (const transition of transitions) {
    const result = applyLifecycleTransition(current, events, transition);
    current = result.updatedRecord;
    events.push(result.event);
  }
  return { finalRecord: current, events };
}
