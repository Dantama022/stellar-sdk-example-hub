import { CorrectiveActionRecord, RootCauseAnalysisId } from './types';
import { RootCauseAnalysisError } from './root-cause-analysis';

export function createCorrectiveAction(input: Partial<CorrectiveActionRecord>): CorrectiveActionRecord {
  if (!input.actionId || !input.actionId.trim()) {
    throw new RootCauseAnalysisError('Corrective action requires an actionId');
  }
  if (!input.linkedInvestigationId || !input.linkedInvestigationId.trim()) {
    throw new RootCauseAnalysisError('Corrective action must link to a valid root cause investigation');
  }
  if (!input.owner || !input.owner.trim()) {
    throw new RootCauseAnalysisError('Corrective action without an owner is prohibited');
  }
  if (!input.expectedOutcome || !input.expectedOutcome.trim()) {
    throw new RootCauseAnalysisError('Corrective action requires measurable success criteria / expected outcome');
  }

  return {
    actionId: input.actionId,
    linkedInvestigationId: input.linkedInvestigationId,
    description: input.description ?? '',
    owner: input.owner,
    expectedOutcome: input.expectedOutcome,
    targetCompletionDate: input.targetCompletionDate ?? new Date().toISOString(),
    approvalStatus: input.approvalStatus ?? 'pending',
    implementationStatus: input.implementationStatus ?? 'not_started',
    verificationCriteria: input.verificationCriteria ?? '',
  };
}

export function getActionsForRootCause(
  actions: CorrectiveActionRecord[],
  investigationId: RootCauseAnalysisId,
): CorrectiveActionRecord[] {
  return actions.filter((a) => a.linkedInvestigationId === investigationId);
}
