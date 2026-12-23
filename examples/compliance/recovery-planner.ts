/**
 * Recovery planning: dependency closure, missing component detection,
 * schema/version compatibility checks, and destination conflict preview (ISSUE-546).
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  BackupBundleManifest,
  BackupBundleVerificationResult,
  BackupManifest,
  RecoveryPlan,
  RecoveryPlanIssue,
  RecoveryPlanStep,
  RecoveryReadinessStatus,
  RecoveryRequest,
} from './backup-recovery-types';

/**
 * Generates an ordered restoration preview and readiness assessment without
 * modifying backup or destination files.
 */
export function planRecovery(
  bundle: BackupBundleManifest,
  verification: BackupBundleVerificationResult,
  request: RecoveryRequest,
): RecoveryPlan {
  const manifestMap = new Map<string, BackupManifest>();
  for (const m of bundle.datasets) {
    manifestMap.set(m.sourceDatasetId, m);
  }

  const issues: RecoveryPlanIssue[] = [];
  const incompatibleVersions: RecoveryPlanIssue[] = [];
  const conflicts: RecoveryPlanIssue[] = [];
  const missingComponents = new Set<string>(bundle.missingDatasetIds ?? []);

  if (!verification.recoverable) {
    issues.push({
      code: 'backup_not_verified',
      severity: 'error',
      message:
        `Backup "${bundle.backupId}" is not verified as recoverable ` +
        `(status: ${verification.overallStatus}).`,
    });
  }

  const targetIds =
    request.targetDatasetIds && request.targetDatasetIds.length > 0
      ? [...new Set(request.targetDatasetIds)].sort((a, b) => a.localeCompare(b))
      : [...manifestMap.keys()].sort((a, b) => a.localeCompare(b));

  const requiredSet = new Set<string>();
  const queue: string[] = [];

  for (const id of targetIds) {
    if (!manifestMap.has(id)) {
      missingComponents.add(id);
      issues.push({
        code: 'missing_target',
        severity: 'error',
        datasetId: id,
        message: `Target dataset "${id}" is not present in backup "${bundle.backupId}".`,
      });
      continue;
    }
    requiredSet.add(id);
    queue.push(id);
  }

  while (queue.length > 0) {
    const id = queue.shift()!;
    const manifest = manifestMap.get(id);
    if (!manifest) {
      continue;
    }
    for (const dep of manifest.relatedDatasetDependencies) {
      const depManifest = manifestMap.get(dep.datasetId);
      if (!depManifest) {
        missingComponents.add(dep.datasetId);
        issues.push({
          code: 'missing_backup_component',
          severity: dep.required ? 'error' : 'warning',
          datasetId: id,
          relatedDatasetId: dep.datasetId,
          message: `Required component "${dep.datasetId}" for "${id}" is missing from the backup.`,
        });
        continue;
      }

      if (depManifest.sourceDatasetVersion !== dep.requiredVersion) {
        const versionIssue: RecoveryPlanIssue = {
          code: 'incompatible_version',
          severity: dep.required ? 'error' : 'warning',
          datasetId: id,
          relatedDatasetId: dep.datasetId,
          message:
            `Dataset "${id}" requires "${dep.datasetId}" v${dep.requiredVersion}, ` +
            `backup contains v${depManifest.sourceDatasetVersion}.`,
        };
        incompatibleVersions.push(versionIssue);
        issues.push(versionIssue);
      }

      if (!requiredSet.has(dep.datasetId)) {
        requiredSet.add(dep.datasetId);
        queue.push(dep.datasetId);
      }
    }
  }

  const ordered = orderManifests(requiredSet, manifestMap);
  const resolvedDest = path.resolve(request.destinationDir);
  const steps: RecoveryPlanStep[] = [];

  ordered.forEach((id, idx) => {
    const manifest = manifestMap.get(id)!;
    const expectedSchema = request.expectedSchemaVersions?.[manifest.datasetType];
    if (expectedSchema && manifest.schemaVersion !== expectedSchema) {
      const schemaIssue: RecoveryPlanIssue = {
        code: 'incompatible_version',
        severity: 'error',
        datasetId: id,
        message:
          `Schema version mismatch for "${id}": backup has v${manifest.schemaVersion}, ` +
          `expected v${expectedSchema}.`,
      };
      incompatibleVersions.push(schemaIssue);
      issues.push(schemaIssue);
    }

    const destPath = path.join(resolvedDest, manifest.fileName);
    const conflictDetected = fs.existsSync(destPath);
    if (conflictDetected) {
      const conflictIssue: RecoveryPlanIssue = {
        code: 'destination_conflict',
        severity: request.allowOverwriteDestination ? 'warning' : 'error',
        datasetId: id,
        message: `Destination already contains "${destPath}".`,
      };
      conflicts.push(conflictIssue);
      issues.push(conflictIssue);
    }

    const hasMissingRequiredDep = manifest.relatedDatasetDependencies.some(
      (dep) => dep.required && !manifestMap.has(dep.datasetId),
    );
    const action: RecoveryPlanStep['action'] =
      !verification.recoverable || hasMissingRequiredDep
        ? 'blocked'
        : conflictDetected && !request.allowOverwriteDestination
          ? 'skip_conflict'
          : 'restore';

    steps.push({
      order: idx + 1,
      datasetId: id,
      datasetVersion: manifest.sourceDatasetVersion,
      datasetType: manifest.datasetType,
      schemaVersion: manifest.schemaVersion,
      sourceFileName: manifest.fileName,
      destinationFilePath: destPath,
      action,
      conflictDetected,
      reason:
        action === 'blocked'
          ? 'Blocked by unverified backup or missing required dependency.'
          : action === 'skip_conflict'
            ? 'Destination file already exists and overwrite is disabled.'
            : conflictDetected
              ? 'Overwrite explicitly permitted.'
              : 'Ready to restore in dependency order.',
    });
  });

  const hasBlocker = issues.some((i) => i.severity === 'error' && i.code !== 'destination_conflict');
  const hasBlockingConflict = conflicts.some((c) => c.severity === 'error');
  const readinessStatus: RecoveryReadinessStatus = hasBlocker
    ? 'blocked'
    : conflicts.length > 0 || hasBlockingConflict
      ? 'ready_with_conflicts'
      : 'ready';

  return {
    recoveryId: request.recoveryId,
    backupId: bundle.backupId,
    createdAt: request.requestedAt,
    destinationDir: resolvedDest,
    steps,
    missingComponents: [...missingComponents].sort((a, b) => a.localeCompare(b)),
    incompatibleVersions,
    conflicts,
    issues,
    readinessStatus,
  };
}

function orderManifests(
  ids: ReadonlySet<string>,
  manifestMap: ReadonlyMap<string, BackupManifest>,
): string[] {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: string[] = [];

  const visit = (id: string): void => {
    if (visited.has(id) || visiting.has(id)) {
      return;
    }
    visiting.add(id);
    const manifest = manifestMap.get(id);
    if (manifest) {
      const deps = manifest.relatedDatasetDependencies
        .map((d) => d.datasetId)
        .filter((d) => ids.has(d))
        .sort((a, b) => a.localeCompare(b));
      for (const depId of deps) {
        visit(depId);
      }
    }
    visiting.delete(id);
    visited.add(id);
    result.push(id);
  };

  for (const id of [...ids].sort((a, b) => a.localeCompare(b))) {
    visit(id);
  }
  return result;
}