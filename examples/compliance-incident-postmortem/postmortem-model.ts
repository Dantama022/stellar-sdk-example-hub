import {
  PostmortemId,
  PostmortemRecord,
  PostmortemStatus,
  RawTimelineEvent,
  ReviewApprovalRecord,
} from './types';

export class PostmortemValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PostmortemValidationError';
  }
}

export const APPLICATION_POSTMORTEM_DISCLAIMER =
  'This postmortem evaluates application-level compliance controls, evidence pipelines, and operational workflows. It does NOT establish a Stellar network protocol failure and does not attribute fault without verified supporting evidence.';

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

export function validatePostmortemId(id: PostmortemId): void {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new PostmortemValidationError(`Invalid postmortemId "${String(id)}"`);
  }
}

export function validateRawTimelineEvent(event: RawTimelineEvent): void {
  if (!event.eventId || !event.eventId.trim()) {
    throw new PostmortemValidationError('RawTimelineEvent requires non-empty eventId');
  }
  if (!event.sourceRecordId || !event.sourceRecordId.trim()) {
    throw new PostmortemValidationError(
      `RawTimelineEvent "${event.eventId}" requires sourceRecordId`,
    );
  }
  if (!Number.isFinite(Date.parse(event.occurredAt))) {
    throw new PostmortemValidationError(
      `RawTimelineEvent "${event.eventId}" has invalid occurredAt "${event.occurredAt}"`,
    );
  }
  if (event.ingestedAt !== undefined && !Number.isFinite(Date.parse(event.ingestedAt))) {
    throw new PostmortemValidationError(
      `RawTimelineEvent "${event.eventId}" has invalid ingestedAt "${event.ingestedAt}"`,
    );
  }
  if (!Array.isArray(event.evidenceRefs)) {
    throw new PostmortemValidationError(
      `RawTimelineEvent "${event.eventId}" requires evidenceRefs array`,
    );
  }
}

export function validatePostmortemRecord(record: PostmortemRecord): void {
  validatePostmortemId(record.postmortemId);
  if (!record.incidentId.trim()) {
    throw new PostmortemValidationError('PostmortemRecord requires incidentId');
  }
  if (!record.executiveSummary.trim() || !record.incidentScope.trim()) {
    throw new PostmortemValidationError(
      `Postmortem "${record.postmortemId}" requires executiveSummary and incidentScope`,
    );
  }
  for (const rc of record.rootCauseCandidates) {
    if (rc.verifiedFact && rc.supportingEvidenceRefs.length === 0) {
      throw new PostmortemValidationError(
        `RootCauseCandidate "${rc.candidateId}" cannot be marked verifiedFact without supportingEvidenceRefs`,
      );
    }
  }
}

const ALLOWED_STATUS_TRANSITIONS: Record<PostmortemStatus, PostmortemStatus[]> = {
  draft: ['under_review'],
  under_review: ['draft', 'approved'],
  approved: ['published', 'under_review'],
  published: ['superseded'],
  superseded: [],
};

export function transitionPostmortemStatus(
  record: PostmortemRecord,
  nextStatus: PostmortemStatus,
  review: ReviewApprovalRecord | undefined,
  now: string,
): PostmortemRecord {
  const allowed = ALLOWED_STATUS_TRANSITIONS[record.status];
  if (!allowed.includes(nextStatus)) {
    throw new PostmortemValidationError(
      `Invalid postmortem status transition: ${record.status} -> ${nextStatus}`,
    );
  }
  if (nextStatus === 'approved' && (!review || review.decision !== 'approved')) {
    throw new PostmortemValidationError(
      'Transitioning postmortem to "approved" requires an approved ReviewApprovalRecord',
    );
  }
  if (review) {
    record.reviewHistory.push(review);
  }
  record.status = nextStatus;
  record.updatedAt = now;
  return record;
}
