import { filterEvidenceForReporting } from './access-filter';
import {
  STANDARD_METRIC_DEFINITIONS,
  validateReportId,
  validateReportingPeriod,
} from './analytics-model';
import { aggregateEvidence } from './evidence-aggregator';
import { analyzeEvidenceIntegrity } from './integrity-analytics';
import { computeStandardMetrics } from './metric-calculator';
import { comparePolicyVersions } from './policy-comparator';
import { analyzeTrends } from './trend-analyzer';
import {
  AccessContext,
  DashboardSummary,
  EvaluationOutcome,
  EvidenceRecord,
  PolicyIdentifier,
  PolicyVersionComparison,
  ReportingFilter,
  ReportingPeriod,
  TimeInterval,
} from './types';

export const APPLICATION_VS_LEDGER_NOTICE =
  'IMPORTANT: Application-level compliance metrics (policy approvals, authorizations, integrity checks) measure internal workflow governance only. They do NOT prove Stellar transaction execution, ledger finality, or regulatory compliance.';

export interface BuildDashboardOptions {
  reportId?: string;
  generatedAt?: string;
  period: ReportingPeriod;
  filter?: ReportingFilter;
  access: AccessContext;
  interval?: TimeInterval;
  minSampleSize?: number;
  policyComparisonPairs?: Array<[PolicyIdentifier, PolicyIdentifier]>;
  previousPeriodRecords?: EvidenceRecord[];
  previousPeriod?: ReportingPeriod;
}

/**
 * Builds a complete, access-filtered compliance evidence analytics dashboard
 * summary with full data provenance, metric definitions, and ledger separation.
 */
export function buildDashboardSummary(
  records: EvidenceRecord[],
  options: BuildDashboardOptions,
): DashboardSummary {
  const reportId = options.reportId ?? 'analytics-report-default';
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const interval = options.interval ?? 'daily';
  const filter: ReportingFilter = { ...options.filter, period: options.period };

  validateReportId(reportId);
  validateReportingPeriod(options.period);

  const filtered = filterEvidenceForReporting(records, filter, options.access);
  const aggregation = aggregateEvidence(filtered.authorizedRecords, { interval });
  const integritySummary = analyzeEvidenceIntegrity(filtered.authorizedRecords);
  const metricResults = computeStandardMetrics(filtered.authorizedRecords, {
    minSampleSize: options.minSampleSize,
  });

  // Also filter previous period records under the same access context (with previousPeriod)
  let filteredPreviousRecords: EvidenceRecord[] | undefined;
  if (options.previousPeriod && options.previousPeriodRecords) {
    const prevFilter: ReportingFilter = { ...options.filter, period: options.previousPeriod };
    filteredPreviousRecords = filterEvidenceForReporting(
      options.previousPeriodRecords,
      prevFilter,
      options.access,
    ).authorizedRecords;
  }

  const trends = analyzeTrends(filtered.authorizedRecords, interval, {
    period: options.period,
    previousRecords: filteredPreviousRecords,
    previousPeriod: options.previousPeriod,
  });

  const policyVersionComparisons: PolicyVersionComparison[] = (
    options.policyComparisonPairs ?? []
  ).map(([basePolicy, targetPolicy]) =>
    comparePolicyVersions(filtered.authorizedRecords, basePolicy, targetPolicy, {
      minComparableSampleSize: options.minSampleSize,
    }),
  );

  // Policy decision distribution across deduplicated authorized records
  const policyDecisionDistribution: Record<EvaluationOutcome | 'unrecorded', number> = {
    approved: 0,
    rejected: 0,
    manual_review: 0,
    indeterminate: 0,
    unrecorded: 0,
  };
  for (const bucket of aggregation.bucketsByDimension.evaluation_decision) {
    const key = bucket.key as EvaluationOutcome | 'unrecorded';
    policyDecisionDistribution[key] = bucket.totalRecords;
  }

  // Ledger outcome reference (kept separate from policy approval metrics)
  const ledgerRateMetric = metricResults.find((m) => m.definitionId === 'ledger_confirmation_rate');
  const submittedCount = ledgerRateMetric?.denominator ?? 0;
  const confirmedCount = ledgerRateMetric?.numerator ?? 0;

  // Access activity summary
  const totalAccessEvents =
    metricResults.find((m) => m.definitionId === 'total_access_events')?.value ?? 0;
  const unauthorizedAttempts =
    metricResults.find((m) => m.definitionId === 'unauthorized_access_attempt_count')?.value ?? 0;

  const unavailableOrIncompleteDatasets: string[] = [...filtered.warnings];
  if (aggregation.uniqueRecordCount === 0) {
    unavailableOrIncompleteDatasets.push('No authorized evidence records found in reporting period.');
  }
  const incompletePoints = trends.points.filter((p) => p.dataCompleteness !== 'complete');
  if (incompletePoints.length > 0) {
    unavailableOrIncompleteDatasets.push(
      `Incomplete evidence detected in ${incompletePoints.length} time bucket(s): ${incompletePoints.map((p) => p.bucketKey).join(', ')}.`,
    );
  }
  if (integritySummary.missingVerificationCount > 0) {
    unavailableOrIncompleteDatasets.push(
      `${integritySummary.missingVerificationCount} record(s) have missing verification results (distinct from failed verification).`,
    );
  }

  const allSourceEvidenceIds = Array.from(
    new Set(
      aggregation.bucketsByDimension.evidence_category.flatMap((b) => b.sourceEvidenceIds),
    ),
  );

  return {
    reportId,
    generatedAt,
    reportingPeriod: options.period,
    appliedFilters: filter,
    applicationVsLedgerNotice: APPLICATION_VS_LEDGER_NOTICE,
    dataProvenance: {
      totalInputRecords: records.length,
      duplicateRecordsRemoved: aggregation.duplicateCount,
      excludedByFilterCount: filtered.excludedByFilterCount,
      excludedByAccessCount: filtered.excludedByAccessCount,
      authorizedRecordsAnalyzed: aggregation.uniqueRecordCount,
      incompleteDatasetsDetected: incompletePoints.length,
      sourceEvidenceIds: allSourceEvidenceIds,
    },
    totalWorkflowsEvaluated: aggregation.uniqueWorkflowCount,
    policyDecisionDistribution,
    policyVersionComparisons,
    evidenceIntegritySummary: integritySummary,
    evidenceCompletenessTrends: trends,
    accessActivitySummary: {
      totalAccessEvents,
      unauthorizedAttempts,
      restrictedRecordsSuppressed: filtered.excludedByAccessCount,
      actorId: options.access.actorId,
      actorRole: options.access.role,
    },
    retentionAndArchivalSummary: {
      ...integritySummary.retentionSummary,
      ...integritySummary.archivalActivity,
    },
    ledgerOutcomeReference: {
      submittedCount,
      confirmedCount,
      confirmationRate: ledgerRateMetric?.value ?? null,
      note: 'Ledger confirmation counts reflect application-recorded Stellar ledger references only and are independent of policy approval.',
    },
    metricDefinitions: Object.values(STANDARD_METRIC_DEFINITIONS),
    metricResults,
    unavailableOrIncompleteDatasets,
  };
}
