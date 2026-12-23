/**
 * Local filesystem backup creation with deterministic SHA-256 manifests,
 * overwrite protection, source preservation, and incomplete backup detection (ISSUE-546).
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  BACKUP_RECOVERY_DISCLAIMER,
  BackupBundleManifest,
  BackupCreationResult,
  BackupManifest,
  BackupPlan,
  BackupStatus,
  ComplianceDataset,
  DatasetBackupRecord,
  computeDatasetDigest,
  datasetFileName,
  isPathInsideOrEqual,
} from './backup-recovery-types';

export interface CreateBackupOptions {
  backupId: string;
  createdAt: string;
  sourceDir?: string;
  backupRootDir: string;
  sourceReference?: string;
  overwrite?: boolean;
  /** Test/demo hook to simulate an interrupted copy omitting selected datasets. */
  omitDatasetIds?: string[];
}

export class BackupExistsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupExistsError';
  }
}

export class UnsafeBackupDestinationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeBackupDestinationError';
  }
}

/**
 * Writes selected datasets and a deterministic bundle manifest into a dedicated
 * backup subdirectory. Never modifies or deletes source datasets.
 */
export function createBackup(
  plan: BackupPlan,
  datasets: readonly ComplianceDataset[],
  options: CreateBackupOptions,
): BackupCreationResult {
  const backupDir = path.resolve(options.backupRootDir, options.backupId);
  if (options.sourceDir && isPathInsideOrEqual(backupDir, options.sourceDir)) {
    throw new UnsafeBackupDestinationError(
      `Backup directory "${backupDir}" must be separate from source directory "${options.sourceDir}".`,
    );
  }

  if (fs.existsSync(backupDir) && !options.overwrite) {
    throw new BackupExistsError(
      `Backup "${options.backupId}" already exists at "${backupDir}". Set overwrite: true to replace it.`,
    );
  }

  fs.mkdirSync(path.join(backupDir, 'datasets'), { recursive: true });

  const byId = new Map<string, ComplianceDataset>();
  for (const ds of datasets) {
    byId.set(ds.datasetId, ds);
  }

  const omitted = new Set(options.omitDatasetIds ?? []);
  const manifests: BackupManifest[] = [];
  const records: DatasetBackupRecord[] = [];
  const missingDatasetIds: string[] = [];
  const warnings: string[] = [];

  for (const item of plan.items) {
    const ds = byId.get(item.datasetId);
    if (!ds || omitted.has(item.datasetId)) {
      missingDatasetIds.push(item.datasetId);
      warnings.push(`Dataset "${item.datasetId}" was not written to backup "${options.backupId}".`);
      continue;
    }

    const fileName = datasetFileName(ds.datasetId);
    const relativePath = path.join('datasets', fileName);
    const fullPath = path.join(backupDir, relativePath);
    const contentDigest = computeDatasetDigest(ds, 'SHA-256');
    const serialized = JSON.stringify(ds, null, 2);

    fs.writeFileSync(fullPath, serialized, 'utf8');

    const manifest: BackupManifest = {
      backupId: options.backupId,
      sourceDatasetId: ds.datasetId,
      sourceDatasetVersion: ds.datasetVersion,
      datasetType: ds.datasetType,
      createdAt: options.createdAt,
      contentDigest,
      digestAlgorithm: 'SHA-256',
      schemaVersion: ds.schemaVersion,
      fileName,
      recordCount: ds.records.length,
      provenance: {
        ...ds.provenance,
        derivedFromDatasetIds: [...ds.provenance.derivedFromDatasetIds].sort((a, b) =>
          a.localeCompare(b),
        ),
      },
      relatedDatasetDependencies: [...ds.dependencies].sort((a, b) =>
        a.datasetId.localeCompare(b.datasetId),
      ),
      backupStatus: 'complete',
    };

    manifests.push(manifest);
    records.push({
      backupId: options.backupId,
      datasetId: ds.datasetId,
      filePath: fullPath,
      manifest,
      writtenAt: options.createdAt,
    });
  }

  const missingPlanDeps = plan.missingDependencies.map((d) => d.datasetId);
  for (const depId of missingPlanDeps) {
    if (!missingDatasetIds.includes(depId)) {
      missingDatasetIds.push(depId);
    }
  }
  missingDatasetIds.sort((a, b) => a.localeCompare(b));

  const incomplete = missingDatasetIds.length > 0 || !plan.canProceed;
  const backupStatus: BackupStatus = incomplete ? 'incomplete' : 'complete';
  const notes: string[] = [];
  if (incomplete) {
    notes.push('Backup is incomplete and cannot be treated as recoverable until resolved.');
  }

  const bundle: BackupBundleManifest = {
    backupId: options.backupId,
    createdAt: options.createdAt,
    planId: plan.planId,
    mode: plan.mode,
    backupStatus,
    sourceReference: options.sourceReference ?? options.sourceDir ?? 'in-memory-fixtures',
    datasets: manifests.sort((a, b) => a.sourceDatasetId.localeCompare(b.sourceDatasetId)),
    missingDatasetIds,
    notes,
    disclaimer: BACKUP_RECOVERY_DISCLAIMER,
  };

  const manifestPath = path.join(backupDir, 'backup-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(bundle, null, 2), 'utf8');

  return {
    backupId: options.backupId,
    backupDir,
    manifestPath,
    bundle,
    records,
    incomplete,
    warnings,
  };
}

/** Reads a previously created backup bundle manifest from disk. */
export function loadBackupBundleManifest(backupDir: string): BackupBundleManifest {
  const manifestPath = path.join(path.resolve(backupDir), 'backup-manifest.json');
  const raw = fs.readFileSync(manifestPath, 'utf8');
  return JSON.parse(raw) as BackupBundleManifest;
}