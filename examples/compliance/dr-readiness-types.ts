/**
 * Shared models, policy contracts, and deterministic time utilities for
 * compliance disaster recovery (DR) readiness assessment (ISSUE-547).
 *
 * Application-level readiness assessment only; does not guarantee off-site
 * cloud durability or Stellar ledger availability unless explicitly verified.
 */
import {
  BackupBundleManifest,
  BackupBundleVerificationResult,
  ComplianceDataset,
  DatasetType,
  IssueSeverity,
  RecoveryValidationResult,
  RestorationExecutionRecord,
} from './backup-recovery-types';

export const DR_READINESS_DISCLAIMER =
  'Application-level disaster recovery readiness assessment only. Readiness reflects verified ' +
  'local evidence supplied to this evaluator and does not control Stellar ledger availability ' +
  'or prove unverified off-site/cloud durability.';

export type DatasetRecoveryTier = 'critical' | 'high' | 'standard' | 'archival';

export type ReadinessStatus = 'ready' | 'degraded' | 'not_ready' | 'unverified';

export type FreshnessStatus = 'fresh' | 'approaching_stale' | 'stale' | 'unverified' | 'missing';

export type ObjectiveStatus = 'compliant' | 'warning' | 'breached' | 'unverified';

export type EvidenceSourceKind =
  | 'verified_backup'
  | 'verified_restoration'
  | 'simulated_estimate'
  | 'unverified_backup'
  | 'missing';

export type RecommendationPriority = 'critical' | 'high' | 'medium' | 'low';

export interface TierObjectivePolicy {
  tier: DatasetRecoveryTier;
  maxBackupAgeMinutes: number;
  maxRpoMinutes: number;
  maxRtoSeconds: number;
  /** Fraction (0-1) of max age / RPO / RTO at which a warning is raised. */
  warningThresholdRatio: number;
  maxRtoMeasurementAgeDays: number;
  requireMeasuredRto: boolean;
  requireVerifiedIntegrity: boolean;
}

export interface RedundancyPolicy {
  minBackupCopies: number;
  minFailureDomains: number;
  requireOffSiteCopy: boolean;
  requireImmutableCopy: boolean;
  forbidSourceOverlap: boolean;
}

export interface DrReadinessPolicy {
  policyId: string;
  policyVersion: string;
  tiers: Record<DatasetRecoveryTier, TierObjectivePolicy>;
  datasetTypeTiers: Record<DatasetType, DatasetRecoveryTier>;
  /** Optional explicit overrides keyed by datasetId. */
  datasetTierOverrides?: Record<string, DatasetRecoveryTier>;
  /** Enforce backupAge <= maxRpoMinutes even when no newer dataset update is recorded. */
  strictWallClockRpo: boolean;
  redundancy: RedundancyPolicy;
}

export interface BackupInventoryEntry {
  bundle: BackupBundleManifest;
  verification: BackupBundleVerificationResult;
  backupDir?: string;
}

export interface StorageLocationRecord {
  locationId: string;
  backupId: string;
  pathOrUri: string;
  failureDomain: string;
  region?: string;
  provider?: string;
  isOffSite: boolean;
  immutable: boolean;
  verifiedAccessible: boolean;
  recordedAt: string;
}

export interface MeasuredRecoveryTiming {
  timingId: string;
  backupId: string;
  datasetIds: string[];
  startedAt: string;
  completedAt: string;
  restorationDurationSeconds: number;
  validationDurationSeconds: number;
  totalRecoverySeconds: number;
  evidenceSource: Exclude<EvidenceSourceKind, 'verified_backup' | 'unverified_backup' | 'missing'>;
  succeeded: boolean;
  validationPassed?: boolean;
  notes?: string;
}

export interface DrEvaluationInput {
  reportId: string;
  evaluatedAt: string;
  inventory: readonly ComplianceDataset[];
  backups: readonly BackupInventoryEntry[];
  storageLocations: readonly StorageLocationRecord[];
  recoveryTimings: readonly MeasuredRecoveryTiming[];
  sourceDirs?: readonly string[];
  policy: DrReadinessPolicy;
}

export interface ReadinessFinding {
  findingId: string;
  code: string;
  category: 'integrity' | 'coverage' | 'freshness' | 'rpo_rto' | 'redundancy';
  severity: 'critical' | IssueSeverity;
  datasetId?: string;
  backupId?: string;
  message: string;
}

export interface ReadinessRecommendation {
  priority: RecommendationPriority;
  category: ReadinessFinding['category'];
  targetRef?: string;
  action: string;
  rationale: string;
}

export interface DatasetFreshnessResult {
  datasetId: string;
  datasetType: DatasetType;
  tier: DatasetRecoveryTier;
  status: FreshnessStatus;
  maxAllowedAgeMinutes: number;
  latestVerifiedBackupId: string | null;
  latestVerifiedBackupAt: string | null;
  latestVerifiedAgeMinutes: number | null;
  latestRawBackupId: string | null;
  latestRawBackupAt: string | null;
  newerUnverifiedBackupPresent: boolean;
  findings: ReadinessFinding[];
}

export interface BackupFreshnessEvaluation {
  evaluatedAt: string;
  overallStatus: FreshnessStatus;
  freshCount: number;
  approachingStaleCount: number;
  staleCount: number;
  unverifiedCount: number;
  missingCount: number;
  datasets: DatasetFreshnessResult[];
  findings: ReadinessFinding[];
}

export interface RpoEvaluationResult {
  datasetId: string;
  datasetType: DatasetType;
  tier: DatasetRecoveryTier;
  status: ObjectiveStatus;
  maxRpoMinutes: number;
  latestVerifiedBackupId: string | null;
  latestVerifiedBackupAt: string | null;
  datasetUpdatedAt: string;
  backupAgeMinutes: number | null;
  unbackedDataLagMinutes: number | null;
  hasUnbackedChanges: boolean;
  marginMinutes: number | null;
  evidenceSource: EvidenceSourceKind;
  findings: ReadinessFinding[];
}

export interface RtoEvaluationResult {
  datasetId: string;
  datasetType: DatasetType;
  tier: DatasetRecoveryTier;
  status: ObjectiveStatus;
  maxRtoSeconds: number;
  latestTimingId: string | null;
  measuredAt: string | null;
  measurementAgeDays: number | null;
  totalRecoverySeconds: number | null;
  marginSeconds: number | null;
  evidenceSource: EvidenceSourceKind;
  isStaleMeasurement: boolean;
  findings: ReadinessFinding[];
}

export interface RpoRtoAssessment {
  evaluatedAt: string;
  rpoStatus: ObjectiveStatus;
  rtoStatus: ObjectiveStatus;
  rpoResults: RpoEvaluationResult[];
  rtoResults: RtoEvaluationResult[];
  findings: ReadinessFinding[];
}

export interface CoverageGap {
  datasetId: string;
  relatedDatasetId?: string;
  requiredVersion?: string;
  foundVersion?: string;
  reason:
    | 'no_backup'
    | 'unverified_backup_only'
    | 'missing_dependency_in_bundle'
    | 'dependency_version_mismatch';
  severity: 'critical' | IssueSeverity;
  message: string;
}

export interface DatasetCoverageItem {
  datasetId: string;
  datasetType: DatasetType;
  tier: DatasetRecoveryTier;
  hasAnyBackup: boolean;
  hasVerifiedBackup: boolean;
  verifiedBackupIds: string[];
  dependencyCompleteBackupIds: string[];
  dependencyComplete: boolean;
  gaps: CoverageGap[];
}

export interface CoverageAssessment {
  totalDatasets: number;
  backedUpDatasets: number;
  verifiedCoveredDatasets: number;
  dependencyCompleteDatasets: number;
  criticalDatasetsTotal: number;
  criticalDatasetsFullyCovered: number;
  coverageRatio: number;
  verifiedCoverageRatio: number;
  uncoveredDatasetIds: string[];
  unverifiedOnlyDatasetIds: string[];
  dependencyIncompleteDatasetIds: string[];
  datasets: DatasetCoverageItem[];
  gaps: CoverageGap[];
  findings: ReadinessFinding[];
}

export interface RedundancyAssessment {
  totalVerifiedLocations: number;
  accessibleCopyCount: number;
  distinctFailureDomains: string[];
  offSiteCopyCount: number;
  immutableCopyCount: number;
  overlappingSourcePaths: string[];
  meetsMinCopies: boolean;
  meetsFailureDomains: boolean;
  meetsOffSiteRequirement: boolean;
  meetsImmutabilityRequirement: boolean;
  isolationSafe: boolean;
  findings: ReadinessFinding[];
  limitations: string[];
}

export interface ReadinessScoreBreakdown {
  totalScore: number;
  maxScore: number;
  integrityScore: number;
  integrityMax: number;
  coverageScore: number;
  coverageMax: number;
  freshnessScore: number;
  freshnessMax: number;
  rpoRtoScore: number;
  rpoRtoMax: number;
  redundancyScore: number;
  redundancyMax: number;
}

export interface DisasterRecoveryReadinessReport {
  reportId: string;
  evaluatedAt: string;
  policyId: string;
  policyVersion: string;
  overallStatus: ReadinessStatus;
  score: ReadinessScoreBreakdown;
  backupCount: number;
  verifiedBackupCount: number;
  failedBackupCount: number;
  freshness: BackupFreshnessEvaluation;
  coverage: CoverageAssessment;
  rpoRto: RpoRtoAssessment;
  redundancy: RedundancyAssessment;
  findings: ReadinessFinding[];
  blockers: ReadinessFinding[];
  recommendations: ReadinessRecommendation[];
  limitations: string[];
  disclaimer: string;
}

export interface ReadinessComparison {
  previousReportId: string;
  currentReportId: string;
  previousStatus: ReadinessStatus;
  currentStatus: ReadinessStatus;
  scoreDelta: number;
  newBlockerCodes: string[];
  resolvedBlockerCodes: string[];
  trend: 'improved' | 'unchanged' | 'regressed';
}

/** Resolves the configured recovery tier for a dataset. */
export function resolveDatasetTier(
  dataset: ComplianceDataset,
  policy: DrReadinessPolicy,
): DatasetRecoveryTier {
  const override = policy.datasetTierOverrides?.[dataset.datasetId];
  if (override) {
    return override;
  }
  return policy.datasetTypeTiers[dataset.datasetType] ?? 'standard';
}

/** Parses an ISO-8601 timestamp strictly, throwing TypeError on invalid input. */
export function parseTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new TypeError(`Invalid ISO timestamp: "${iso}".`);
  }
  return ms;
}

/** Elapsed minutes from `fromIso` to `toIso` (negative if `fromIso` is in the future). */
export function ageMinutesBetween(fromIso: string, toIso: string): number {
  const deltaMs = parseTimestampMs(toIso) - parseTimestampMs(fromIso);
  return Math.round((deltaMs / 60000) * 100) / 100;
}

/** Elapsed seconds from `startIso` to `endIso`. */
export function durationSecondsBetween(startIso: string, endIso: string): number {
  const deltaMs = parseTimestampMs(endIso) - parseTimestampMs(startIso);
  return Math.round((deltaMs / 1000) * 100) / 100;
}

/** Checks whether a specific dataset passed verification inside a backup entry. */
export function isDatasetVerifiedInBackup(
  entry: BackupInventoryEntry,
  datasetId: string,
): boolean {
  const hasManifest = entry.bundle.datasets.some((m) => m.sourceDatasetId === datasetId);
  if (!hasManifest) {
    return false;
  }
  if (!entry.verification.recoverable) {
    return false;
  }
  const perDataset = entry.verification.datasetResults.find((r) => r.datasetId === datasetId);
  return perDataset ? perDataset.valid : false;
}

/**
 * Converts a completed ISSUE-546 RestorationExecutionRecord (and optional
 * RecoveryValidationResult) into a MeasuredRecoveryTiming evidence record.
 */
export function timingFromRestorationExecution(
  timingId: string,
  execution: RestorationExecutionRecord,
  validation?: RecoveryValidationResult,
): MeasuredRecoveryTiming {
  const restorationDurationSeconds = Math.max(
    0,
    durationSecondsBetween(execution.startedAt, execution.completedAt),
  );
  const validationDurationSeconds = validation
    ? Math.max(0, durationSecondsBetween(execution.completedAt, validation.validatedAt))
    : 0;
  const succeeded = execution.status === 'completed' && (validation ? validation.valid : true);
  const completedAt = validation ? validation.validatedAt : execution.completedAt;

  return {
    timingId,
    backupId: execution.backupId,
    datasetIds: [...execution.restoredDatasetIds].sort((a, b) => a.localeCompare(b)),
    startedAt: execution.startedAt,
    completedAt,
    restorationDurationSeconds,
    validationDurationSeconds,
    totalRecoverySeconds:
      Math.round((restorationDurationSeconds + validationDurationSeconds) * 100) / 100,
    evidenceSource: 'verified_restoration',
    succeeded,
    validationPassed: validation?.valid,
    notes: succeeded
      ? 'Derived from completed restoration execution.'
      : `Restoration ended with status "${execution.status}".`,
  };
}