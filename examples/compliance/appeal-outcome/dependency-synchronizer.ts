import { DecisionRevision, DownstreamRecord, ImplementationStep, RecordStatus } from './types';

export interface SyncPlanInput {
  operationId: string;
  revision: DecisionRevision | null;
  records: readonly DownstreamRecord[];
  affectedVerificationIds: readonly string[];
  citedEvidenceIds: readonly string[];
}

/**
 * Plans changes for affected records only. With no revision and no verification
 * to revalidate (an upheld appeal) the plan is empty.
 */
export function planSynchronization(input: SyncPlanInput): ImplementationStep[] {
  const { operationId, revision, records, affectedVerificationIds } = input;
  if (!revision && affectedVerificationIds.length === 0) return [];
  const steps: ImplementationStep[] = [];
  const decisionId = revision?.decisionId ?? records[0]?.decisionId;
  const step = (
    kind: ImplementationStep['kind'],
    targetId: string,
    detail: Partial<ImplementationStep>,
  ): void => {
    steps.push({
      stepId: `${operationId}:${steps.length + 1}`,
      kind,
      targetId,
      status: 'pending',
      ...detail,
    });
  };
  if (revision) step('create_revision', revision.revisionId, { revision });

  const revisionFor = (record: DownstreamRecord): string =>
    revision?.revisionId ?? record.decisionRevisionId;
  const update = (before: DownstreamRecord, status: RecordStatus, revisionId: string): void => {
    step('update_record', before.recordId, {
      before,
      after: { ...before, status, decisionRevisionId: revisionId },
    });
  };
  const create = (record: DownstreamRecord): void => {
    step('create_record', record.recordId, { after: record });
  };

  for (const record of [...records].sort((a, b) => a.recordId.localeCompare(b.recordId))) {
    if (record.status === 'superseded' || record.status === 'voided') continue;
    const affected =
      !!record.verificationId && affectedVerificationIds.includes(record.verificationId);
    if (record.type === 'decision_report') {
      // The old report stays as history, pointing at the revision it described.
      if (revision) update(record, 'superseded', record.decisionRevisionId);
    } else if (record.type === 'evidence_reference') {
      if (revision && record.evidenceId && input.citedEvidenceIds.includes(record.evidenceId)) {
        update(record, 'current', revision.revisionId);
      }
    } else if (affected) {
      const status =
        record.type === 'verification_requirement' ? 'revalidation_required' : 'needs_review';
      update(record, status, revisionFor(record));
    }
  }

  for (const verificationId of affectedVerificationIds) {
    create({
      recordId: `${operationId}:revalidate:${verificationId}`,
      type: 'revalidation_task',
      decisionId: decisionId!,
      decisionRevisionId: revision?.revisionId ?? `${decisionId}:r0`,
      status: 'open',
      verificationId,
    });
  }
  if (revision) {
    create({
      recordId: `${operationId}:report`,
      type: 'decision_report',
      decisionId: revision.decisionId,
      decisionRevisionId: revision.revisionId,
      status: 'pending_generation',
    });
    if (revision.state === 'pending_revalidation') {
      create({
        recordId: `${operationId}:human-review`,
        type: 'review_request',
        decisionId: revision.decisionId,
        decisionRevisionId: revision.revisionId,
        status: 'open',
      });
    }
  }
  return steps;
}
