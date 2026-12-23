/**
 * Analyzes backup coverage and transitive dependency completeness across
 * registered compliance datasets (ISSUE-547).
 */
import { BackupManifest, ComplianceDataset } from './backup-recovery-types';
import {
  BackupInventoryEntry,
  CoverageAssessment,
  CoverageGap,
  DatasetCoverageItem,
  DrReadinessPolicy,
  ReadinessFinding,
  isDatasetVerifiedInBackup,
  resolveDatasetTier,
} from './dr-readiness-types';

export function analyzeBackupCoverage(
  inventory: readonly ComplianceDataset[],
  backups: readonly BackupInventoryEntry[],
  policy: DrReadinessPolicy,
): CoverageAssessment {
  const sortedDatasets = [...inventory].sort((a, b) => a.datasetId.localeCompare(b.datasetId));
  const datasets: DatasetCoverageItem[] = [];
  const allGaps: CoverageGap[] = [];
  const allFindings: ReadinessFinding[] = [];
  const uncoveredDatasetIds: string[] = [];
  const unverifiedOnlyDatasetIds: string[] = [];
  const dependencyIncompleteDatasetIds: string[] = [];

  let backedUpDatasets = 0;
  let verifiedCoveredDatasets = 0;
  let dependencyCompleteDatasets = 0;
  let criticalDatasetsTotal = 0;
  let criticalDatasetsFullyCovered = 0;

  for (const ds of sortedDatasets) {
    const tier = resolveDatasetTier(ds, policy);
    const isCriticalOrHigh = tier === 'critical' || tier === 'high';
    if (tier === 'critical') {
      criticalDatasetsTotal += 1;
    }

    const rawMatching = backups.filter((b) =>
      b.bundle.datasets.some((m) => m.sourceDatasetId === ds.datasetId),
    );
    const verifiedMatching = rawMatching.filter((b) => isDatasetVerifiedInBackup(b, ds.datasetId));

    const hasAnyBackup = rawMatching.length > 0;
    const hasVerifiedBackup = verifiedMatching.length > 0;
    const verifiedBackupIds = verifiedMatching
      .map((b) => b.bundle.backupId)
      .sort((a, b) => a.localeCompare(b));

    const dependencyCompleteBackupIds: string[] = [];
    const gaps: CoverageGap[] = [];

    if (!hasAnyBackup) {
      uncoveredDatasetIds.push(ds.datasetId);
      const gap: CoverageGap = {
        datasetId: ds.datasetId,
        reason: 'no_backup',
        severity: isCriticalOrHigh ? 'critical' : 'warning',
        message: `Dataset "${ds.datasetId}" (${tier}) has no backup in inventory.`,
      };
      gaps.push(gap);
      allFindings.push({
        findingId: `cov-none-${ds.datasetId}`,
        code: 'dataset_not_covered',
        category: 'coverage',
        severity: gap.severity,
        datasetId: ds.datasetId,
        message: gap.message,
      });
    } else if (!hasVerifiedBackup) {
      backedUpDatasets += 1;
      unverifiedOnlyDatasetIds.push(ds.datasetId);
      const gap: CoverageGap = {
        datasetId: ds.datasetId,
        reason: 'unverified_backup_only',
        severity: isCriticalOrHigh ? 'critical' : 'error',
        message: `Dataset "${ds.datasetId}" (${tier}) only appears in unverified backup(s).`,
      };
      gaps.push(gap);
      allFindings.push({
        findingId: `cov-unverified-${ds.datasetId}`,
        code: 'dataset_unverified_backup_only',
        category: 'coverage',
        severity: gap.severity,
        datasetId: ds.datasetId,
        message: gap.message,
      });
    } else {
      backedUpDatasets += 1;
      verifiedCoveredDatasets += 1;

      // Verify transitive dependency closure in at least one verified bundle.
      let bestBundleGaps: CoverageGap[] | null = null;
      for (const entry of verifiedMatching) {
        const bundleGaps = checkBundleDependencyClosure(ds.datasetId, entry, isCriticalOrHigh);
        if (bundleGaps.length === 0) {
          dependencyCompleteBackupIds.push(entry.bundle.backupId);
        } else if (bestBundleGaps === null || bundleGaps.length < bestBundleGaps.length) {
          bestBundleGaps = bundleGaps;
        }
      }
      dependencyCompleteBackupIds.sort((a, b) => a.localeCompare(b));

      if (dependencyCompleteBackupIds.length === 0 && bestBundleGaps) {
        dependencyIncompleteDatasetIds.push(ds.datasetId);
        gaps.push(...bestBundleGaps);
        for (const gap of bestBundleGaps) {
          allFindings.push({
            findingId: `cov-dep-${ds.datasetId}-${gap.relatedDatasetId ?? 'unknown'}`,
            code: gap.reason,
            category: 'coverage',
            severity: gap.severity,
            datasetId: ds.datasetId,
            message: gap.message,
          });
        }
      }
    }

    const dependencyComplete = dependencyCompleteBackupIds.length > 0;
    if (dependencyComplete) {
      dependencyCompleteDatasets += 1;
      if (tier === 'critical') {
        criticalDatasetsFullyCovered += 1;
      }
    }

    allGaps.push(...gaps);
    datasets.push({
      datasetId: ds.datasetId,
      datasetType: ds.datasetType,
      tier,
      hasAnyBackup,
      hasVerifiedBackup,
      verifiedBackupIds,
      dependencyCompleteBackupIds,
      dependencyComplete,
      gaps,
    });
  }

  const totalDatasets = sortedDatasets.length;
  const coverageRatio =
    totalDatasets === 0 ? 0 : Math.round((backedUpDatasets / totalDatasets) * 10000) / 10000;
  const verifiedCoverageRatio =
    totalDatasets === 0
      ? 0
      : Math.round((verifiedCoveredDatasets / totalDatasets) * 10000) / 10000;

  return {
    totalDatasets,
    backedUpDatasets,
    verifiedCoveredDatasets,
    dependencyCompleteDatasets,
    criticalDatasetsTotal,
    criticalDatasetsFullyCovered,
    coverageRatio,
    verifiedCoverageRatio,
    uncoveredDatasetIds,
    unverifiedOnlyDatasetIds,
    dependencyIncompleteDatasetIds,
    datasets,
    gaps: allGaps,
    findings: allFindings,
  };
}

function checkBundleDependencyClosure(
  rootDatasetId: string,
  entry: BackupInventoryEntry,
  isCriticalOrHigh: boolean,
): CoverageGap[] {
  const manifestMap = new Map<string, BackupManifest>();
  for (const m of entry.bundle.datasets) {
    manifestMap.set(m.sourceDatasetId, m);
  }

  const gaps: CoverageGap[] = [];
  const visited = new Set<string>();
  const queue: string[] = [rootDatasetId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) {
      continue;
    }
    visited.add(currentId);

    const manifest = manifestMap.get(currentId);
    if (!manifest) {
      continue;
    }

    for (const dep of manifest.relatedDatasetDependencies) {
      if (!dep.required) {
        continue;
      }
      const depManifest = manifestMap.get(dep.datasetId);
      if (!depManifest) {
        gaps.push({
          datasetId: rootDatasetId,
          relatedDatasetId: dep.datasetId,
          requiredVersion: dep.requiredVersion,
          reason: 'missing_dependency_in_bundle',
          severity: isCriticalOrHigh ? 'critical' : 'warning',
          message:
            `Backup "${entry.bundle.backupId}" holds "${currentId}" but omits required ` +
            `dependency "${dep.datasetId}".`,
        });
        continue;
      }

      if (depManifest.sourceDatasetVersion !== dep.requiredVersion) {
        gaps.push({
          datasetId: rootDatasetId,
          relatedDatasetId: dep.datasetId,
          requiredVersion: dep.requiredVersion,
          foundVersion: depManifest.sourceDatasetVersion,
          reason: 'dependency_version_mismatch',
          severity: isCriticalOrHigh ? 'error' : 'warning',
          message:
            `Backup "${entry.bundle.backupId}" holds "${dep.datasetId}" v${depManifest.sourceDatasetVersion}, ` +
            `but "${currentId}" requires v${dep.requiredVersion}.`,
        });
      }

      if (!visited.has(dep.datasetId)) {
        queue.push(dep.datasetId);
      }
    }
  }

  return gaps;
}