/**
 * Types for the Stellar Transaction Workflow Compliance Evidence Analytics
 * and Reporting Dashboard (ISSUE-500).
 *
 * All analytics metrics are application-level compliance indicators unless
 * explicitly marked with `scope: 'stellar_ledger_reference'`. Application-level
 * policy approval never proves Stellar transaction execution or regulatory
 * compliance.
 */

export type AnalyticsReportId = string;

export interface ReportingPeriod {
  /** Inclusive ISO-8601 UTC start timestamp. */
  start: string;
  /** Exclusive ISO-8601 UTC end timestamp. */
  end: string;
  /** Optional human-readable label (e.g., "2026-W01", "December 2026"). */
  label?: string;
}

export type EvidenceCategory =
  | 'policy_evaluation'
  | 'authorization'
  | 'transaction_submission'
  | 'ledger_outcome'
  | 'evidence_integrity'
  | 'evidence_retention'
  | 'access_activity';

export type MetricCategory = EvidenceCategory;

export interface PolicyIdentifier {
  policyId: string;
  version: string;
}

export type WorkflowStatus =
  | 'pending'
  | 'evaluated'
  | 'authorized'
  | 'submitted'
  | 'confirmed'
  | 'failed'
  | 'rejected'
  | 'aborted';

export type EvaluationOutcome =
  | 'approved'
  | 'rejected'
  | 'manual_review'
  | 'indeterminate';

export type AggregationDimension =
  | 'policy_version'
  | 'workflow_type'
  | 'evaluation_decision'
  | 'evidence_category'
  | 'environment'
  | 'time_period';

export type MetricKind =
  | 'count'
  | 'percentage'
  | 'ratio'
  | 'min'
  | 'max'
  | 'average'
  | 'distribution';

export type MetricScope = 'application_compliance' | 'stellar_ledger_reference';

export interface MetricDefinition {
  id: string;
  name: string;
  category: MetricCategory;
  kind: MetricKind;
  description: string;
  calculationMethod: string;
  numeratorDescription?: string;
  denominatorDescription?: string;
  unit: string;
  scope: MetricScope;
}

export type DataCompletenessState = 'complete' | 'partial' | 'empty';

export interface MetricResult {
  definitionId: string;
  category: MetricCategory;
  kind: MetricKind;
  scope: MetricScope;
  /** Null when denominator is zero or dataset is empty/uncomputable. */
  value: number | null;
  sampleSize: number;
  numerator?: number;
  denominator?: number;
  minSampleSizeRequired?: number;
  insufficientSample: boolean;
  dataCompleteness: DataCompletenessState;
  distribution?: Record<string, number>;
  /** Traceable evidence record IDs used in this calculation. */
  sourceEvidenceIds: string[];
  /** Traceable workflow IDs used in this calculation. */
  sourceWorkflowIds: string[];
  warnings: string[];
}

export type IntegrityVerificationStatus =
  | 'valid'
  | 'invalid'
  | 'incomplete'
  | 'unverifiable'
  | 'missing_verification';

export type RetentionStatus =
  | 'active'
  | 'archived'
  | 'restored'
  | 'expiring_soon'
  | 'expired'
  | 'preservation_hold';

export type SensitivityLevel = 'public' | 'internal' | 'restricted' | 'confidential';

export type AccessRole = 'viewer' | 'auditor' | 'compliance_officer' | 'admin';

export interface EvidenceRecord {
  evidenceId: string;
  workflowId: string;
  workflowType: string;
  environment: string;
  category: EvidenceCategory;
  policyId: string;
  policyVersion: string;
  workflowStatus: WorkflowStatus;
  evaluationOutcome?: EvaluationOutcome;
  integrityStatus: IntegrityVerificationStatus;
  /** Ratio in [0, 1] representing how complete this evidence package is. */
  completenessScore: number;
  missingCategories?: EvidenceCategory[];
  retentionStatus: RetentionStatus;
  archivalAction?: 'archived' | 'restored' | 'none';
  preservationHold?: boolean;
  retentionExpiresAt?: string;
  /** ISO-8601 UTC timestamp. */
  timestamp: string;
  processingDurationMs?: number;
  /** Optional Stellar transaction hash reference (not proof of execution). */
  txHash?: string;
  ledgerSequence?: number;
  ledgerConfirmed?: boolean;
  sensitivity: SensitivityLevel;
  accessEventsCount?: number;
  unauthorizedAccessAttempts?: number;
  metadata?: Record<string, string | number | boolean | null>;
  /** Sensitive payload that must never appear in analytics reports. */
  sensitiveDetails?: Record<string, unknown>;
}

export interface DeduplicationResult {
  unique: EvidenceRecord[];
  duplicateIds: string[];
  duplicateCount: number;
}

export interface IntegrityStatusBreakdown {
  valid: number;
  invalid: number;
  incomplete: number;
  unverifiable: number;
  missingVerification: number;
}

export interface AggregatedBucket {
  dimension: AggregationDimension;
  key: string;
  totalRecords: number;
  uniqueWorkflowCount: number;
  evaluationCounts: {
    approved: number;
    rejected: number;
    manualReview: number;
    indeterminate: number;
    unrecorded: number;
  };
  /** Denominator is evaluated records (approved + rejected + manualReview + indeterminate). */
  approvalRate: number | null;
  rejectionRate: number | null;
  manualReviewRate: number | null;
  /** Average completeness score across unique records in this bucket. */
  completenessRate: number | null;
  missingEvidenceCount: number;
  failedVerificationCount: number;
  integrityBreakdown: IntegrityStatusBreakdown;
  sourceEvidenceIds: string[];
  sourceWorkflowIds: string[];
}

export interface EvidenceAggregationResult {
  totalInputRecords: number;
  uniqueRecordCount: number;
  duplicateCount: number;
  duplicateEvidenceIds: string[];
  uniqueWorkflowCount: number;
  overallCompletenessRate: number | null;
  bucketsByDimension: Record<AggregationDimension, AggregatedBucket[]>;
}

export type TimeInterval = 'daily' | 'weekly' | 'monthly';

export interface TimeSeriesPoint {
  bucketKey: string;
  interval: TimeInterval;
  recordCount: number;
  workflowCount: number;
  approvalRate: number | null;
  rejectionRate: number | null;
  manualReviewRate: number | null;
  manualReviewVolume: number;
  evidenceCompletenessRate: number | null;
  integrityFailureCount: number;
  missingVerificationCount: number;
  dataCompleteness: DataCompletenessState;
  sourceEvidenceIds: string[];
}

export interface PeriodDelta {
  metric: string;
  currentValue: number | null;
  previousValue: number | null;
  absoluteDelta: number | null;
  significant: boolean;
}

export interface PeriodComparison {
  currentPeriod: ReportingPeriod;
  previousPeriod: ReportingPeriod;
  currentSampleSize: number;
  previousSampleSize: number;
  currentCompletenessRate: number | null;
  previousCompletenessRate: number | null;
  changeAttribution: 'observed_shift' | 'inconclusive_incomplete_data' | 'no_significant_change';
  deltas: PeriodDelta[];
  warnings: string[];
}

export interface TrendAnalysisResult {
  interval: TimeInterval;
  points: TimeSeriesPoint[];
  periodComparison?: PeriodComparison;
}

export interface PolicyVersionMetrics {
  policy: PolicyIdentifier;
  sampleSize: number;
  workflowCount: number;
  approvalRate: number | null;
  rejectionRate: number | null;
  manualReviewRate: number | null;
  indeterminateRate: number | null;
  evidenceCompletenessRate: number | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  environments: string[];
  workflowTypes: string[];
  sourceEvidenceIds: string[];
}

export interface PolicyTransitionPoint {
  timestamp: string;
  fromPolicy: PolicyIdentifier;
  toPolicy: PolicyIdentifier;
  environment: string;
}

export interface PolicyVersionComparison {
  basePolicy: PolicyVersionMetrics;
  targetPolicy: PolicyVersionMetrics;
  deltas: {
    approvalRateDelta: number | null;
    rejectionRateDelta: number | null;
    manualReviewRateDelta: number | null;
    indeterminateRateDelta: number | null;
    evidenceCompletenessDelta: number | null;
  };
  comparable: boolean;
  comparabilityWarnings: string[];
  transitionPoints: PolicyTransitionPoint[];
  interpretationDisclaimer: string;
}

export interface RepeatedIntegrityFailure {
  workflowId: string;
  policyKey: string;
  failureCount: number;
  evidenceIds: string[];
}

export interface IntegrityAnalyticsSummary {
  totalRecordsChecked: number;
  breakdown: IntegrityStatusBreakdown;
  integrityFailureCount: number;
  missingVerificationCount: number;
  repeatedFailures: RepeatedIntegrityFailure[];
  archivalActivity: {
    archivedCount: number;
    restoredCount: number;
  };
  retentionSummary: {
    activeCount: number;
    archivedCount: number;
    restoredCount: number;
    expiringSoonCount: number;
    expiredCount: number;
    preservationHoldCount: number;
  };
  failureEvidenceIds: string[];
  unverifiableEvidenceIds: string[];
  missingVerificationEvidenceIds: string[];
}

export interface AccessContext {
  actorId: string;
  role: AccessRole;
  allowedEnvironments?: string[];
  allowedPolicies?: string[];
  maxSensitivity?: SensitivityLevel;
}

export interface ReportingFilter {
  period?: ReportingPeriod;
  policyId?: string;
  policyVersion?: string;
  environment?: string;
  workflowType?: string;
  evidenceCategory?: EvidenceCategory;
  minGroupSizeForBreakdown?: number;
}

export interface FilteredEvidenceResult {
  authorizedRecords: EvidenceRecord[];
  excludedByFilterCount: number;
  excludedByAccessCount: number;
  restrictedBreakdownSuppressed: boolean;
  warnings: string[];
}

export interface DataProvenanceSummary {
  totalInputRecords: number;
  duplicateRecordsRemoved: number;
  excludedByFilterCount: number;
  excludedByAccessCount: number;
  authorizedRecordsAnalyzed: number;
  incompleteDatasetsDetected: number;
  sourceEvidenceIds: string[];
}

export interface AccessActivitySummary {
  totalAccessEvents: number;
  unauthorizedAttempts: number;
  restrictedRecordsSuppressed: number;
  actorId: string;
  actorRole: AccessRole;
}

export interface DashboardSummary {
  reportId: AnalyticsReportId;
  generatedAt: string;
  reportingPeriod: ReportingPeriod;
  appliedFilters: ReportingFilter;
  applicationVsLedgerNotice: string;
  dataProvenance: DataProvenanceSummary;
  totalWorkflowsEvaluated: number;
  policyDecisionDistribution: Record<EvaluationOutcome | 'unrecorded', number>;
  policyVersionComparisons: PolicyVersionComparison[];
  evidenceIntegritySummary: IntegrityAnalyticsSummary;
  evidenceCompletenessTrends: TrendAnalysisResult;
  accessActivitySummary: AccessActivitySummary;
  retentionAndArchivalSummary: IntegrityAnalyticsSummary['retentionSummary'] &
    IntegrityAnalyticsSummary['archivalActivity'];
  ledgerOutcomeReference: {
    submittedCount: number;
    confirmedCount: number;
    confirmationRate: number | null;
    note: string;
  };
  metricDefinitions: MetricDefinition[];
  metricResults: MetricResult[];
  unavailableOrIncompleteDatasets: string[];
}

export interface AnalyticsReport {
  schemaVersion: '1.0.0';
  summary: DashboardSummary;
  selectedEvidenceReferences: Array<{
    metricId: string;
    metricName: string;
    sampleSize: number;
    evidenceIds: string[];
    workflowIds: string[];
  }>;
}
