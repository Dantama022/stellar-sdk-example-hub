/**
 * Tracks remediation lifecycle for recovery drill findings with validated
 * status transitions, audit history, and backlog aggregation (ISSUE-549).
 */
import {
  DrillFailureClassification,
  DrillRemediationBacklogSummary,
  DrillRemediationRecord,
  DrillRemediationStatus,
  DrillRemediationVerificationMethod,
} from './drill-analysis-types';

const ALLOWED_TRANSITIONS: Record<DrillRemediationStatus, readonly DrillRemediationStatus[]> = {
  open: ['in_progress', 'rejected'],
  in_progress: ['implemented', 'open', 'rejected'],
  implemented: ['verified', 'reopened', 'in_progress'],
  verified: ['closed', 'reopened'],
  reopened: ['in_progress', 'implemented', 'rejected'],
  closed: ['reopened'],
  rejected: ['reopened'],
};

export class InvalidRemediationTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRemediationTransitionError';
  }
}

export interface CreateDrillRemediationInput {
  remediationId: string;
  title: string;
  description?: string;
  owner: string;
  targetCompletionDate: string;
  createdAt: string;
  classification: DrillFailureClassification;
  verificationMethod?: DrillRemediationVerificationMethod;
}

export function createRemediationFromClassification(
  input: CreateDrillRemediationInput,
): DrillRemediationRecord {
  const { classification } = input;
  return {
    remediationId: input.remediationId,
    title: input.title,
    description: input.description ?? classification.recommendedAction,
    owner: input.owner,
    targetCompletionDate: input.targetCompletionDate,
    linkedDrillIds: [classification.drillId],
    linkedFailureFingerprints: [classification.fingerprint],
    failureCategory: classification.category,
    severity: classification.severity,
    status: 'open',
    verificationMethod: input.verificationMethod ?? 'follow_up_drill',
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    history: [
      {
        fromStatus: null,
        toStatus: 'open',
        changedAt: input.createdAt,
        changedBy: input.owner,
        note: `Created from drill finding "${classification.classificationId}" (${classification.fingerprint}).`,
      },
    ],
  };
}

export interface TransitionRemediationInput {
  nextStatus: DrillRemediationStatus;
  changedBy: string;
  changedAt: string;
  note: string;
  verificationDrillId?: string;
}

/** Returns an updated copy of the remediation record or throws on illegal transitions. */
export function transitionRemediationStatus(
  record: DrillRemediationRecord,
  input: TransitionRemediationInput,
): DrillRemediationRecord {
  const allowed = ALLOWED_TRANSITIONS[record.status];
  if (!allowed.includes(input.nextStatus)) {
    throw new InvalidRemediationTransitionError(
      `Cannot transition remediation "${record.remediationId}" from "${record.status}" to "${input.nextStatus}".`,
    );
  }

  if (
    input.nextStatus === 'verified' &&
    record.verificationMethod === 'follow_up_drill' &&
    !input.verificationDrillId?.trim()
  ) {
    throw new InvalidRemediationTransitionError(
      `Remediation "${record.remediationId}" requires a verificationDrillId to mark status "verified".`,
    );
  }

  const nextLinkedDrills =
    input.verificationDrillId && !record.linkedDrillIds.includes(input.verificationDrillId)
      ? [...record.linkedDrillIds, input.verificationDrillId].sort((a, b) => a.localeCompare(b))
      : [...record.linkedDrillIds];

  return {
    ...record,
    status: input.nextStatus,
    updatedAt: input.changedAt,
    implementedAt: input.nextStatus === 'implemented' ? input.changedAt : record.implementedAt,
    verifiedAt: input.nextStatus === 'verified' ? input.changedAt : record.verifiedAt,
    closedAt: input.nextStatus === 'closed' ? input.changedAt : record.closedAt,
    verificationDrillId: input.verificationDrillId ?? record.verificationDrillId,
    linkedDrillIds: nextLinkedDrills,
    history: [
      ...record.history,
      {
        fromStatus: record.status,
        toStatus: input.nextStatus,
        changedAt: input.changedAt,
        changedBy: input.changedBy,
        note: input.note,
        verificationDrillId: input.verificationDrillId,
      },
    ],
  };
}

export function linkDrillToRemediation(
  record: DrillRemediationRecord,
  drillId: string,
  changedAt: string,
  changedBy: string,
  note?: string,
): DrillRemediationRecord {
  if (record.linkedDrillIds.includes(drillId)) {
    return record;
  }
  return {
    ...record,
    updatedAt: changedAt,
    linkedDrillIds: [...record.linkedDrillIds, drillId].sort((a, b) => a.localeCompare(b)),
    history: [
      ...record.history,
      {
        fromStatus: record.status,
        toStatus: record.status,
        changedAt,
        changedBy,
        note: note ?? `Linked drill "${drillId}" to remediation.`,
      },
    ],
  };
}

export function summarizeRemediationBacklog(
  records: readonly DrillRemediationRecord[],
): DrillRemediationBacklogSummary {
  let openCount = 0;
  let inProgressCount = 0;
  let implementedCount = 0;
  let verifiedCount = 0;
  let reopenedCount = 0;
  let closedCount = 0;
  let rejectedCount = 0;
  let unresolvedCriticalCount = 0;

  for (const r of records) {
    if (r.status === 'open') openCount += 1;
    else if (r.status === 'in_progress') inProgressCount += 1;
    else if (r.status === 'implemented') implementedCount += 1;
    else if (r.status === 'verified') verifiedCount += 1;
    else if (r.status === 'reopened') reopenedCount += 1;
    else if (r.status === 'closed') closedCount += 1;
    else if (r.status === 'rejected') rejectedCount += 1;

    const isUnresolved = r.status !== 'verified' && r.status !== 'closed' && r.status !== 'rejected';
    if (isUnresolved && r.severity === 'critical') {
      unresolvedCriticalCount += 1;
    }
  }

  return {
    total: records.length,
    openCount,
    inProgressCount,
    implementedCount,
    verifiedCount,
    reopenedCount,
    closedCount,
    rejectedCount,
    unresolvedCriticalCount,
  };
}