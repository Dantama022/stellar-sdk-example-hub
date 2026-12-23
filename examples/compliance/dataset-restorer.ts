/**
 * Controlled dataset restoration into an isolated destination directory.
 * Preserves source and backup data, restores in dependency order, verifies
 * written digests, and halts safely when a required dependency is unavailable (ISSUE-546).
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  BackupBundleManifest,
  BackupManifest,
  ComplianceDataset,
  RecoveryPlan,
  RestorationExecutionRecord,
  RestorationOperationRecord,
  computeDatasetDigest,
  isPathInsideOrEqual,
} from './backup-recovery-types';

export interface RestoreOptions {
  backupDir: string;
  sourceDir?: string;
  startedAt: string;
  completedAt?: string;
  dryRun?: boolean;
  /** Test/demo hook to fail safely after a specified dataset is restored. */
  failAfterDatasetId?: string;
}

export class UnsafeRestoreDestinationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRestoreDestinationError';
  }
}

/**
 * Restores planned datasets from `backupDir` into `plan.destinationDir`.
 * Rejects overlapping source or backup directories.
 */
export function restoreDatasets(
  bundle: BackupBundleManifest,
  plan: RecoveryPlan,
  options: RestoreOptions,
): RestorationExecutionRecord {
  const backupDir = path.resolve(options.backupDir);
  const destinationDir = path.resolve(plan.destinationDir);

  if (isPathInsideOrEqual(destinationDir, backupDir)) {
    throw new UnsafeRestoreDestinationError(
      `Destination directory "${destinationDir}" must be separate from backup directory "${backupDir}".`,
    );
  }
  if (options.sourceDir && isPathInsideOrEqual(destinationDir, options.sourceDir)) {
    throw new UnsafeRestoreDestinationError(
      `Destination directory "${destinationDir}" must be separate from source directory "${options.sourceDir}".`,
    );
  }

  const completedAt = options.completedAt ?? options.startedAt;
  const manifestMap = new Map<string, BackupManifest>();
  for (const m of bundle.datasets) {
    manifestMap.set(m.sourceDatasetId, m);
  }

  const operations: RestorationOperationRecord[] = [];
  const restoredDatasetIds: string[] = [];
  const failedDatasetIds: string[] = [];
  const skippedDatasetIds: string[] = [];
  const blockedDatasetIds: string[] = [];
  const warnings: string[] = [];

  if (options.dryRun) {
    for (const step of plan.steps) {
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: path.join(backupDir, 'datasets', step.sourceFileName),
        destinationFilePath: step.destinationFilePath,
        action: step.action === 'restore' ? 'restore' : 'skip',
        status: step.action === 'blocked' ? 'blocked' : 'skipped',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: false,
        message: `Dry-run preview: ${step.reason}`,
      });
      skippedDatasetIds.push(step.datasetId);
    }
    return {
      recoveryId: plan.recoveryId,
      backupId: bundle.backupId,
      destinationDir,
      startedAt: options.startedAt,
      completedAt,
      status: 'dry_run',
      restoredDatasetIds,
      failedDatasetIds,
      skippedDatasetIds,
      blockedDatasetIds,
      operations,
      warnings,
    };
  }

  if (plan.missingComponents.length > 0 || plan.steps.some((s) => s.action === 'blocked')) {
    for (const step of plan.steps) {
      blockedDatasetIds.push(step.datasetId);
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: path.join(backupDir, 'datasets', step.sourceFileName),
        destinationFilePath: step.destinationFilePath,
        action: 'halt',
        status: 'blocked',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: false,
        message: 'Restoration halted safely due to missing dependency or unverified backup.',
      });
    }
    return {
      recoveryId: plan.recoveryId,
      backupId: bundle.backupId,
      destinationDir,
      startedAt: options.startedAt,
      completedAt,
      status: 'halted_missing_dependency',
      restoredDatasetIds,
      failedDatasetIds,
      skippedDatasetIds,
      blockedDatasetIds,
      operations,
      warnings: [
        `Missing components prevented restoration: ${plan.missingComponents.join(', ') || 'unverified backup'}.`,
      ],
    };
  }

  fs.mkdirSync(destinationDir, { recursive: true });
  let halted = false;

  for (const step of plan.steps) {
    const srcPath = path.join(backupDir, 'datasets', step.sourceFileName);
    const manifest = manifestMap.get(step.datasetId);

    if (halted) {
      blockedDatasetIds.push(step.datasetId);
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: srcPath,
        destinationFilePath: step.destinationFilePath,
        action: 'halt',
        status: 'blocked',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: false,
        message: 'Blocked because an earlier restoration step failed.',
      });
      continue;
    }

    if (step.action === 'skip_conflict') {
      skippedDatasetIds.push(step.datasetId);
      warnings.push(`Skipped "${step.datasetId}" due to existing destination file.`);
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: srcPath,
        destinationFilePath: step.destinationFilePath,
        action: 'skip',
        status: 'skipped',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: false,
        message: step.reason,
      });
      continue;
    }

    if (!manifest || !fs.existsSync(srcPath)) {
      failedDatasetIds.push(step.datasetId);
      halted = true;
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: srcPath,
        destinationFilePath: step.destinationFilePath,
        action: 'halt',
        status: 'failed',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: false,
        message: `Backup source file not found at "${srcPath}".`,
      });
      continue;
    }

    try {
      const content = fs.readFileSync(srcPath, 'utf8');
      const parsed = JSON.parse(content) as ComplianceDataset;
      const digest = computeDatasetDigest(parsed, manifest.digestAlgorithm);
      if (digest !== manifest.contentDigest) {
        failedDatasetIds.push(step.datasetId);
        halted = true;
        operations.push({
          operationId: `op-${step.order}-${step.datasetId}`,
          datasetId: step.datasetId,
          sourceFilePath: srcPath,
          destinationFilePath: step.destinationFilePath,
          action: 'halt',
          status: 'failed',
          startedAt: options.startedAt,
          completedAt,
          digestVerified: false,
          message: `Digest verification failed before restoring "${step.datasetId}".`,
        });
        continue;
      }

      fs.writeFileSync(step.destinationFilePath, content, 'utf8');
      const verifyWritten = JSON.parse(
        fs.readFileSync(step.destinationFilePath, 'utf8'),
      ) as ComplianceDataset;
      const writtenDigest = computeDatasetDigest(verifyWritten, manifest.digestAlgorithm);
      const digestVerified = writtenDigest === manifest.contentDigest;

      if (!digestVerified) {
        failedDatasetIds.push(step.datasetId);
        halted = true;
        operations.push({
          operationId: `op-${step.order}-${step.datasetId}`,
          datasetId: step.datasetId,
          sourceFilePath: srcPath,
          destinationFilePath: step.destinationFilePath,
          action: 'restore',
          status: 'failed',
          startedAt: options.startedAt,
          completedAt,
          digestVerified: false,
          message: `Post-write digest mismatch for "${step.datasetId}".`,
        });
        continue;
      }

      restoredDatasetIds.push(step.datasetId);
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: srcPath,
        destinationFilePath: step.destinationFilePath,
        action: 'restore',
        status: 'succeeded',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: true,
        message: `Restored "${step.datasetId}" v${manifest.sourceDatasetVersion} and verified SHA-256.`,
      });

      if (options.failAfterDatasetId === step.datasetId) {
        halted = true;
        warnings.push(`Simulated restoration interruption after "${step.datasetId}".`);
      }
    } catch (err) {
      failedDatasetIds.push(step.datasetId);
      halted = true;
      operations.push({
        operationId: `op-${step.order}-${step.datasetId}`,
        datasetId: step.datasetId,
        sourceFilePath: srcPath,
        destinationFilePath: step.destinationFilePath,
        action: 'restore',
        status: 'failed',
        startedAt: options.startedAt,
        completedAt,
        digestVerified: false,
        message: `Failed restoring "${step.datasetId}": ${(err as Error).message}`,
      });
    }
  }

  const status: RestorationExecutionRecord['status'] =
    failedDatasetIds.length > 0
      ? 'failed'
      : blockedDatasetIds.length > 0 || skippedDatasetIds.length > 0
        ? 'incomplete'
        : 'completed';

  return {
    recoveryId: plan.recoveryId,
    backupId: bundle.backupId,
    destinationDir,
    startedAt: options.startedAt,
    completedAt,
    status,
    restoredDatasetIds,
    failedDatasetIds,
    skippedDatasetIds,
    blockedDatasetIds,
    operations,
    warnings,
  };
}