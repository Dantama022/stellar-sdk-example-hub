/**
 * Backup planning with transitive dependency discovery, version consistency checks,
 * and deterministic topological ordering (ISSUE-546).
 */
import {
  BackupDependencyRef,
  BackupPlan,
  BackupPlanIssue,
  BackupPlanItem,
  ComplianceDataset,
} from './backup-recovery-types';

export interface BackupPlanOptions {
  planId: string;
  createdAt: string;
  mode: 'full' | 'selected';
  selectedDatasetIds?: string[];
}

/**
 * Produces a read-only backup plan without modifying source datasets.
 * Dependencies are placed before the datasets that depend on them.
 */
export function planBackup(
  datasets: readonly ComplianceDataset[],
  options: BackupPlanOptions,
): BackupPlan {
  const byId = new Map<string, ComplianceDataset>();
  for (const ds of datasets) {
    byId.set(ds.datasetId, ds);
  }

  const issues: BackupPlanIssue[] = [];
  const missingDependencies: BackupDependencyRef[] = [];
  const versionMismatches: BackupPlanIssue[] = [];
  const includedReason = new Map<string, BackupPlanItem['includedReason']>();

  const requestedIds =
    options.mode === 'full'
      ? [...byId.keys()].sort((a, b) => a.localeCompare(b))
      : [...new Set(options.selectedDatasetIds ?? [])].sort((a, b) => a.localeCompare(b));

  const queue: string[] = [];
  for (const id of requestedIds) {
    if (!byId.has(id)) {
      issues.push({
        code: 'missing_target',
        severity: 'error',
        datasetId: id,
        message: `Requested dataset "${id}" was not found in source datasets.`,
      });
      continue;
    }
    includedReason.set(id, options.mode === 'full' ? 'full_backup' : 'requested');
    queue.push(id);
  }

  const discovered = new Set<string>(queue);
  const missingKeys = new Set<string>();

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const current = byId.get(currentId);
    if (!current) {
      continue;
    }

    const sortedDeps = [...current.dependencies].sort((a, b) =>
      a.datasetId.localeCompare(b.datasetId),
    );
    for (const dep of sortedDeps) {
      const target = byId.get(dep.datasetId);
      if (!target) {
        const key = `${currentId}->${dep.datasetId}`;
        if (!missingKeys.has(key)) {
          missingKeys.add(key);
          missingDependencies.push(dep);
          issues.push({
            code: 'missing_dependency',
            severity: dep.required ? 'error' : 'warning',
            datasetId: currentId,
            relatedDatasetId: dep.datasetId,
            message: `Dataset "${currentId}" depends on missing "${dep.datasetId}" (${dep.relationship}).`,
          });
        }
        continue;
      }

      if (target.datasetVersion !== dep.requiredVersion) {
        const mismatch: BackupPlanIssue = {
          code: 'version_mismatch',
          severity: dep.required ? 'error' : 'warning',
          datasetId: currentId,
          relatedDatasetId: dep.datasetId,
          message:
            `Dataset "${currentId}" requires "${dep.datasetId}" v${dep.requiredVersion}, ` +
            `but source contains v${target.datasetVersion}.`,
        };
        versionMismatches.push(mismatch);
        issues.push(mismatch);
      }

      if (!discovered.has(dep.datasetId)) {
        discovered.add(dep.datasetId);
        includedReason.set(dep.datasetId, 'required_dependency');
        queue.push(dep.datasetId);
      }
    }
  }

  const orderedIds = topologicalOrder([...discovered], byId, issues);
  const items: BackupPlanItem[] = orderedIds.map((id, idx) => {
    const ds = byId.get(id)!;
    return {
      datasetId: ds.datasetId,
      datasetVersion: ds.datasetVersion,
      datasetType: ds.datasetType,
      schemaVersion: ds.schemaVersion,
      order: idx + 1,
      includedReason: includedReason.get(id) ?? 'required_dependency',
      dependencies: [...ds.dependencies].sort((a, b) => a.datasetId.localeCompare(b.datasetId)),
    };
  });

  const hasError = issues.some((issue) => issue.severity === 'error');
  return {
    planId: options.planId,
    mode: options.mode,
    createdAt: options.createdAt,
    requestedDatasetIds: requestedIds,
    items,
    missingDependencies,
    versionMismatches,
    issues,
    canProceed: !hasError,
  };
}

function topologicalOrder(
  ids: readonly string[],
  byId: ReadonlyMap<string, ComplianceDataset>,
  issues: BackupPlanIssue[],
): string[] {
  const idSet = new Set(ids);
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: string[] = [];

  const visit = (id: string): void => {
    if (visited.has(id)) {
      return;
    }
    if (visiting.has(id)) {
      issues.push({
        code: 'cyclic_dependency',
        severity: 'warning',
        datasetId: id,
        message: `Cyclic dependency detected involving dataset "${id}".`,
      });
      return;
    }
    visiting.add(id);
    const ds = byId.get(id);
    if (ds) {
      const deps = [...ds.dependencies]
        .map((d) => d.datasetId)
        .filter((d) => idSet.has(d))
        .sort((a, b) => a.localeCompare(b));
      for (const depId of deps) {
        visit(depId);
      }
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(id);
  };

  for (const id of [...ids].sort((a, b) => a.localeCompare(b))) {
    visit(id);
  }
  return ordered;
}