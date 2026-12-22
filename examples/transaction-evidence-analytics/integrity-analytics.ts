import { deduplicateEvidence } from './evidence-aggregator';
import {
  EvidenceRecord,
  IntegrityAnalyticsSummary,
  IntegrityStatusBreakdown,
  RepeatedIntegrityFailure,
} from './types';

export interface IntegrityAnalyticsOptions {
  repeatedFailureThreshold?: number;
}

/**
 * Aggregates evidence verification outcomes, archival/restoration activity,
 * retention status, and repeated integrity failures while distinguishing
 * verification failures (`invalid`) from missing verification results
 * (`missing_verification`) and unverifiable packages (`unverifiable`).
 */
export function analyzeEvidenceIntegrity(
  rawRecords: EvidenceRecord[],
  options: IntegrityAnalyticsOptions = {},
): IntegrityAnalyticsSummary {
  const repeatedThreshold = options.repeatedFailureThreshold ?? 2;
  const { unique: records } = deduplicateEvidence(rawRecords);

  const breakdown: IntegrityStatusBreakdown = {
    valid: 0,
    invalid: 0,
    incomplete: 0,
    unverifiable: 0,
    missingVerification: 0,
  };

  const retentionSummary = {
    activeCount: 0,
    archivedCount: 0,
    restoredCount: 0,
    expiringSoonCount: 0,
    expiredCount: 0,
    preservationHoldCount: 0,
  };

  let archivedActivityCount = 0;
  let restoredActivityCount = 0;

  const failureEvidenceIds: string[] = [];
  const unverifiableEvidenceIds: string[] = [];
  const missingVerificationEvidenceIds: string[] = [];
  const failuresByWorkflow = new Map<
    string,
    { policyKey: string; evidenceIds: string[] }
  >();

  for (const r of records) {
    switch (r.integrityStatus) {
      case 'valid':
        breakdown.valid += 1;
        break;
      case 'invalid': {
        breakdown.invalid += 1;
        failureEvidenceIds.push(r.evidenceId);
        const existing = failuresByWorkflow.get(r.workflowId);
        if (existing) {
          existing.evidenceIds.push(r.evidenceId);
        } else {
          failuresByWorkflow.set(r.workflowId, {
            policyKey: `${r.policyId}@${r.policyVersion}`,
            evidenceIds: [r.evidenceId],
          });
        }
        break;
      }
      case 'incomplete':
        breakdown.incomplete += 1;
        break;
      case 'unverifiable':
        breakdown.unverifiable += 1;
        unverifiableEvidenceIds.push(r.evidenceId);
        break;
      case 'missing_verification':
        breakdown.missingVerification += 1;
        missingVerificationEvidenceIds.push(r.evidenceId);
        break;
    }

    if (r.archivalAction === 'archived') archivedActivityCount += 1;
    if (r.archivalAction === 'restored') restoredActivityCount += 1;

    switch (r.retentionStatus) {
      case 'active':
        retentionSummary.activeCount += 1;
        break;
      case 'archived':
        retentionSummary.archivedCount += 1;
        break;
      case 'restored':
        retentionSummary.restoredCount += 1;
        break;
      case 'expiring_soon':
        retentionSummary.expiringSoonCount += 1;
        break;
      case 'expired':
        retentionSummary.expiredCount += 1;
        break;
      case 'preservation_hold':
        retentionSummary.preservationHoldCount += 1;
        break;
    }

    if (r.preservationHold && r.retentionStatus !== 'preservation_hold') {
      retentionSummary.preservationHoldCount += 1;
    }
  }

  const repeatedFailures: RepeatedIntegrityFailure[] = [];
  for (const [workflowId, info] of failuresByWorkflow.entries()) {
    if (info.evidenceIds.length >= repeatedThreshold) {
      repeatedFailures.push({
        workflowId,
        policyKey: info.policyKey,
        failureCount: info.evidenceIds.length,
        evidenceIds: info.evidenceIds,
      });
    }
  }
  repeatedFailures.sort((a, b) => b.failureCount - a.failureCount);

  return {
    totalRecordsChecked: records.length,
    breakdown,
    integrityFailureCount: breakdown.invalid,
    missingVerificationCount: breakdown.missingVerification,
    repeatedFailures,
    archivalActivity: {
      archivedCount: archivedActivityCount,
      restoredCount: restoredActivityCount,
    },
    retentionSummary,
    failureEvidenceIds,
    unverifiableEvidenceIds,
    missingVerificationEvidenceIds,
  };
}
