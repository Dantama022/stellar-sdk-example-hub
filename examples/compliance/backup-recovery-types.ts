/**
 * Shared models and deterministic helpers for compliance audit dataset
 * retention, backup planning, integrity verification, and recovery (ISSUE-546).
 *
 * Application-level data protection workflow only; does not modify or control
 * Stellar network ledger state.
 */
import * as path from 'path';
import { computeEvidenceDigest } from '../compliance-evidence-provenance/evidence-fingerprint';
import { DigestAlgorithm } from '../compliance-evidence-provenance/types';

export const BACKUP_RECOVERY_DISCLAIMER =
  'Application-level local backup verification only. Verified local backups do not equate to ' +
  'off-site disaster recovery, cloud durability, or Stellar ledger recovery.';

export type DatasetType =
  | 'compliance_decisions'
  | 'lifecycle_events'
  | 'evidence_references'
  | 'policy_versions'
  | 'schema_definitions'
  | 'migration_manifests'
  | 'transformation_provenance'
  | 'configuration_metadata';

export type BackupStatus = 'complete' | 'incomplete' | 'corrupted';

export type RecoveryReadinessStatus = 'ready' | 'ready_with_conflicts' | 'blocked';

export type IssueSeverity = 'info' | 'warning' | 'error';

export interface BackupDependencyRef {
  datasetId: string;
  datasetType: DatasetType;
  requiredVersion: string;
  relationship: string;
  required: boolean;
}

export interface DatasetProvenance {
  sourceSystem: string;
  derivedFromDatasetIds: string[];
  transformationManifestId?: string;
  network?: 'PUBLIC' | 'TESTNET' | 'FUTURENET' | string;
}

export interface ComplianceDataset {
  datasetId: string;
  datasetVersion: string;
  datasetType: DatasetType;
  schemaVersion: string;
  updatedAt: string;
  provenance: DatasetProvenance;
  dependencies: BackupDependencyRef[];
  records: Record<string, unknown>[];
  metadata?: Record<string, unknown>;
}

export interface BackupPlanIssue {
  code: 'missing_dependency' | 'version_mismatch' | 'missing_target' | 'cyclic_dependency';
  severity: IssueSeverity;
  datasetId: string;
  relatedDatasetId?: string;
  message: string;
}

export interface BackupPlanItem {
  datasetId: string;
  datasetVersion: string;
  datasetType: DatasetType;
  schemaVersion: string;
  order: number;
  includedReason: 'requested' | 'required_dependency' | 'full_backup';
  dependencies: BackupDependencyRef[];
}

export interface BackupPlan {
  planId: string;
  mode: 'full' | 'selected';
  createdAt: string;
  requestedDatasetIds: string[];
  items: BackupPlanItem[];
  missingDependencies: BackupDependencyRef[];
  versionMismatches: BackupPlanIssue[];
  issues: BackupPlanIssue[];
  canProceed: boolean;
}

export interface BackupManifest {
  backupId: string;
  sourceDatasetId: string;
  sourceDatasetVersion: string;
  datasetType: DatasetType;
  createdAt: string;
  contentDigest: string;
  digestAlgorithm: DigestAlgorithm;
  schemaVersion: string;
  fileName: string;
  recordCount: number;
  provenance: DatasetProvenance;
  relatedDatasetDependencies: BackupDependencyRef[];
  backupStatus: BackupStatus;
}

export interface DatasetBackupRecord {
  backupId: string;
  datasetId: string;
  filePath: string;
  manifest: BackupManifest;
  writtenAt: string;
}

export interface BackupBundleManifest {
  backupId: string;
  createdAt: string;
  planId: string;
  mode: 'full' | 'selected';
  backupStatus: BackupStatus;
  sourceReference: string;
  datasets: BackupManifest[];
  missingDatasetIds: string[];
  notes: string[];
  disclaimer: string;
}

export interface BackupCreationResult {
  backupId: string;
  backupDir: string;
  manifestPath: string;
  bundle: BackupBundleManifest;
  records: DatasetBackupRecord[];
  incomplete: boolean;
  warnings: string[];
}

export interface BackupVerificationIssue {
  code:
    | 'missing_bundle_manifest'
    | 'incomplete_manifest'
    | 'missing_backup_file'
    | 'malformed_backup_file'
    | 'digest_mismatch'
    | 'dataset_id_mismatch'
    | 'schema_version_mismatch'
    | 'dataset_version_mismatch'
    | 'missing_dependency'
    | 'dependency_version_mismatch'
    | 'unsupported_algorithm';
  severity: IssueSeverity;
  datasetId?: string;
  relatedDatasetId?: string;
  message: string;
}

export interface BackupVerificationResult {
  backupId: string;
  datasetId: string;
  verifiedAt: string;
  valid: boolean;
  expectedDigest: string;
  actualDigest: string | null;
  issues: BackupVerificationIssue[];
}

export interface BackupBundleVerificationResult {
  backupId: string;
  verifiedAt: string;
  overallStatus: 'verified' | 'failed' | 'incomplete';
  recoverable: boolean;
  datasetResults: BackupVerificationResult[];
  issues: BackupVerificationIssue[];
  limitations: string[];
}

export interface RecoveryRequest {
  recoveryId: string;
  backupId: string;
  targetDatasetIds?: string[];
  destinationDir: string;
  requestedAt: string;
  requestedBy: string;
  dryRun?: boolean;
  allowOverwriteDestination?: boolean;
  expectedSchemaVersions?: Partial<Record<DatasetType, string>>;
}

export interface RecoveryPlanStep {
  order: number;
  datasetId: string;
  datasetVersion: string;
  datasetType: DatasetType;
  schemaVersion: string;
  sourceFileName: string;
  destinationFilePath: string;
  action: 'restore' | 'skip_conflict' | 'blocked';
  conflictDetected: boolean;
  reason: string;
}

export interface RecoveryPlanIssue {
  code:
    | 'backup_not_verified'
    | 'missing_backup_component'
    | 'incompatible_version'
    | 'destination_conflict'
    | 'missing_target';
  severity: IssueSeverity;
  datasetId?: string;
  relatedDatasetId?: string;
  message: string;
}

export interface RecoveryPlan {
  recoveryId: string;
  backupId: string;
  createdAt: string;
  destinationDir: string;
  steps: RecoveryPlanStep[];
  missingComponents: string[];
  incompatibleVersions: RecoveryPlanIssue[];
  conflicts: RecoveryPlanIssue[];
  issues: RecoveryPlanIssue[];
  readinessStatus: RecoveryReadinessStatus;
}

export interface RestorationOperationRecord {
  operationId: string;
  datasetId: string;
  sourceFilePath: string;
  destinationFilePath: string;
  action: 'restore' | 'skip' | 'halt';
  status: 'succeeded' | 'failed' | 'skipped' | 'blocked';
  startedAt: string;
  completedAt: string;
  digestVerified: boolean;
  message: string;
}

export interface RestorationExecutionRecord {
  recoveryId: string;
  backupId: string;
  destinationDir: string;
  startedAt: string;
  completedAt: string;
  status: 'completed' | 'incomplete' | 'halted_missing_dependency' | 'failed' | 'dry_run';
  restoredDatasetIds: string[];
  failedDatasetIds: string[];
  skippedDatasetIds: string[];
  blockedDatasetIds: string[];
  operations: RestorationOperationRecord[];
  warnings: string[];
}

export interface RecoveryValidationFinding {
  code:
    | 'missing_restored_file'
    | 'structural_integrity_failure'
    | 'digest_mismatch'
    | 'missing_evidence_reference'
    | 'missing_decision_reference'
    | 'missing_provenance_dependency'
    | 'missing_policy_reference'
    | 'lifecycle_reconstruction_failure'
    | 'lifecycle_warning';
  severity: IssueSeverity;
  datasetId: string;
  recordRef?: string;
  message: string;
}

export interface LifecycleReconstructionSummary {
  decisionId: string;
  safe: boolean;
  finalState: string | null;
  lastSafeState: string | null;
  eventCount: number;
  problems: string[];
  warnings: string[];
}

export interface RecoveryValidationResult {
  recoveryId: string;
  backupId: string;
  validatedAt: string;
  valid: boolean;
  structuralValid: boolean;
  referentialValid: boolean;
  provenanceValid: boolean;
  digestsMatched: boolean;
  lifecycleReconstructions: LifecycleReconstructionSummary[];
  missingEvidenceRefs: string[];
  findings: RecoveryValidationFinding[];
}

export interface BackupRecoveryReport {
  reportId: string;
  generatedAt: string;
  backupId: string;
  sourceDatasetRefs: string[];
  backupCreationStatus: BackupStatus;
  integrityVerification: BackupBundleVerificationResult;
  recoveryPlan: RecoveryPlan;
  restorationExecution?: RestorationExecutionRecord;
  restoredDatasetRefs: string[];
  dependencyResolution: {
    resolvedCount: number;
    missingDependencies: string[];
    versionIssues: string[];
  };
  validationFindings: RecoveryValidationFinding[];
  recoveryReadinessStatus: RecoveryReadinessStatus;
  unresolvedLimitations: string[];
  disclaimer: string;
}

/**
 * Strips `undefined` object properties recursively so canonical JSON digests
 * remain identical before and after JSON serialization to disk.
 */
export function normalizeForDigest<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForDigest(item)) as unknown as T;
  }
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      result[key] = normalizeForDigest(entry);
    }
  }
  return result as T;
}

/** Computes a deterministic SHA-256 digest over a ComplianceDataset. */
export function computeDatasetDigest(
  dataset: ComplianceDataset,
  algorithm: DigestAlgorithm = 'SHA-256',
): string {
  const normalized = normalizeForDigest(dataset) as unknown as Record<string, unknown>;
  return computeEvidenceDigest(normalized, algorithm);
}

/** Cross-platform check preventing backup or restore writes into overlapping directories. */
export function isPathInsideOrEqual(candidate: string, base: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(candidate));
  return (
    rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

/** Safe, deterministic filename derived from a dataset identifier. */
export function datasetFileName(datasetId: string): string {
  const safe = datasetId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${safe}.json`;
}