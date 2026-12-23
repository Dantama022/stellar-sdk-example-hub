import type { MigrationPlan, VersionedAuditDataset } from './audit-schema-versioning';
import { detectSchemaVersion } from './audit-schema-versioning';
import { MigrationRegistry } from './migration-registry';

export function planMigration(dataset: VersionedAuditDataset, targetVersion: string, registry: MigrationRegistry): MigrationPlan {
  const detected = detectSchemaVersion(dataset);
  const sourceVersion = detected.schemaVersion ?? 'unknown';
  const conflicts = registry.findConflicts();
  const preview: string[] = [];
  const steps = [] as MigrationPlan['steps'];
  const missingSteps: string[] = [];

  if (!detected.ok) {
    return { sourceVersion, targetVersion, steps: [], deterministicOrder: [], missingSteps: ['source-version-unresolved'], conflictingDefinitions: conflicts, preview: ['Cannot plan migration: source schema version missing or invalid.'], canExecute: false };
  }

  // simple linear path search (DAG over version edges)
  const path = findPath(sourceVersion, targetVersion, registry);
  if (!path) {
    missingSteps.push(`No migration path from ${sourceVersion} to ${targetVersion}`);
  } else {
    for (const step of path) {
      steps.push(step);
      preview.push(`${step.id}: ${step.fromVersion} -> ${step.toVersion} (${step.reversible ? 'reversible' : 'irreversible'}) - ${step.description}`);
    }
  }

  return {
    sourceVersion,
    targetVersion,
    steps,
    deterministicOrder: steps.map((s) => s.id),
    missingSteps,
    conflictingDefinitions: conflicts,
    preview,
    canExecute: detected.ok && missingSteps.length === 0 && conflicts.length === 0 && steps.length > 0,
  };
}

function findPath(source: string, target: string, registry: MigrationRegistry) {
  if (source === target) return [];
  const queue: Array<{ version: string; path: ReturnType<MigrationRegistry['list']> }> = [{ version: source, path: [] }];
  const seen = new Set<string>([source]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const edges = registry.list().filter((m) => m.fromVersion === cur.version).sort((a, b) => a.toVersion.localeCompare(b.toVersion) || a.id.localeCompare(b.id));
    for (const edge of edges) {
      if (seen.has(edge.toVersion)) continue;
      const nextPath = [...cur.path, edge];
      if (edge.toVersion === target) return nextPath;
      seen.add(edge.toVersion);
      queue.push({ version: edge.toVersion, path: nextPath });
    }
  }
  return null;
}
