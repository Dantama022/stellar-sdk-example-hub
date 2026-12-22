import {
  InvestigationRecord,
  InvestigationStatus,
  RootCauseCategory,
  VerificationStatus,
} from './types';

export class RootCauseAnalysisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RootCauseAnalysisError';
  }
}

export const SUPPORTED_ROOT_CAUSE_CATEGORIES: RootCauseCategory[] = [
  'policy_ambiguity',
  'incorrect_implementation',
  'incomplete_evidence_collection',
  'data_quality_failure',
  'reviewer_training_gap',
  'access_control_weakness',
  'workflow_configuration_error',
  'external_dependency_failure',
];

export function validateRootCauseCategory(category: string): RootCauseCategory {
  if (!SUPPORTED_ROOT_CAUSE_CATEGORIES.includes(category as RootCauseCategory)) {
    throw new RootCauseAnalysisError(`Unsupported root cause category: "${category}"`);
  }
  return category as RootCauseCategory;
}

export function createInvestigation(input: Partial<InvestigationRecord>): InvestigationRecord {
  if (!input.investigationId || !input.investigationId.trim()) {
    throw new RootCauseAnalysisError('Investigation requires a valid investigationId');
  }
  if (!input.investigationOwner || !input.investigationOwner.trim()) {
    throw new RootCauseAnalysisError('Corrective action or investigation without an owner is prohibited');
  }
  const category = validateRootCauseCategory(input.rootCauseCategory ?? 'policy_ambiguity');

  return {
    investigationId: input.investigationId,
    relatedFindingIds: input.relatedFindingIds ?? [],
    samplingRunRefs: input.samplingRunRefs ?? [],
    evidenceCategory: input.evidenceCategory ?? 'transaction_record',
    rootCauseCategory: category,
    status: input.status ?? 'initiated',
    contributingFactors: input.contributingFactors ?? [],
    supportingEvidenceRefs: input.supportingEvidenceRefs ?? [],
    investigationOwner: input.investigationOwner,
    analysisTimestamp: input.analysisTimestamp ?? new Date().toISOString(),
    verificationStatus: input.verificationStatus ?? 'unverified',
    proposedRootCause: input.proposedRootCause,
    reviewerId: input.reviewerId,
    reviewComment: input.reviewComment,
    reopenHistory: input.reopenHistory ?? [],
  };
}

export function transitionInvestigationStatus(
  record: InvestigationRecord,
  nextStatus: InvestigationStatus,
  actorId: string,
  comment?: string,
): InvestigationRecord {
  if (record.status === 'closed' && nextStatus !== 'reopened') {
    throw new RootCauseAnalysisError('Closed investigation can only transition to reopened');
  }
  if (nextStatus === 'confirmed' || nextStatus === 'reviewed') {
    if (record.supportingEvidenceRefs.length === 0) {
      throw new RootCauseAnalysisError('Missing investigation evidence required for review/confirmation');
    }
  }
  let reopenHistory = record.reopenHistory;
  if (nextStatus === 'reopened') {
    reopenHistory = [
      ...(record.reopenHistory ?? []),
      {
        reopenedAt: new Date().toISOString(),
        reopenedBy: actorId,
        reason: comment ?? 'Reopened per compliance review control',
      },
    ];
  }
  return {
    ...record,
    status: nextStatus,
    reopenHistory,
  };
}

export function verifyAndCloseInvestigation(
  record: InvestigationRecord,
  verifierId: string,
  success: boolean,
): InvestigationRecord {
  if (!verifierId || !verifierId.trim()) {
    throw new RootCauseAnalysisError('Independent verification requires a verifierId');
  }
  if (verifierId === record.investigationOwner) {
    throw new RootCauseAnalysisError('Independent corrective action review requires a different reviewer than owner');
  }
  return {
    ...record,
    verificationStatus: success ? 'verified' : 'failed_verification',
    status: success ? 'closed' : record.status,
  };
}
