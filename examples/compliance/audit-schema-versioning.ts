/**
 * ISSUE-543: Audit dataset schema versioning and migration manager.
 * Application-level; preserves original source data; no live network access.
 */

export interface DatasetManifest {
  datasetId: string;
  schemaVersion: string;
  createdAt: string;
  recordCounts: Record<string, number>;
  serializationFormat: 'json';
  source?: { system?: string; note?: string };
}

export interface VersionedAuditDataset {
  manifest: DatasetManifest;
  records: Record<string, unknown>[];
}

export interface MigrationDefinition<T = VersionedAuditDataset> {
  id: string;
  fromVersion: string;
  toVersion: string;
  description: string;
  reversible: boolean;
  dependencies?: string[];
  transform: (dataset: T) => T;
  validate?: (dataset: T) => { ok: boolean; errors: string[] };
}

export interface MigrationExecutionRecord {
  migrationId: string;
  fromVersion: string;
  toVersion: string;
  startedAt: string;
  completedAt?: string;
  status: 'planned' | 'succeeded' | 'failed';
  error?: string;
  recordsProcessed: number;
}

export interface SchemaCompatibilityResult {
  ok: boolean;
  schemaVersion?: string;
  reason?: string;
  unsupportedFutureVersion?: boolean;
  missingVersion?: boolean;
}

export interface MigrationPlan {
  sourceVersion: string;
  targetVersion: string;
  steps: MigrationDefinition[];
  deterministicOrder: string[];
  missingSteps: string[];
  conflictingDefinitions: string[];
  preview: string[];
  canExecute: boolean;
}

export interface MigrationReport {
  generatedAt: string;
  sourceVersion: string;
  targetVersion: string;
  plan: { steps: string[]; missingSteps: string[]; conflicts: string[] };
  executed: MigrationExecutionRecord[];
  validation: { before: { ok: boolean; errors: string[] }; after: { ok: boolean; errors: string[] } };
  dataIntegrity: { sourceCount: number; migratedCount: number; preservedRequiredFields: boolean; referentialIntegrityOk: boolean; lifecycleReconstructable: boolean };
  warnings: string[];
  limitations: string[];
  outputDatasetId?: string;
  status: 'planned' | 'succeeded' | 'failed';
  failure?: string;
}

export function cloneDataset<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function detectSchemaVersion(dataset: VersionedAuditDataset): SchemaCompatibilityResult {
  const v = dataset?.manifest?.schemaVersion;
  if (v === undefined || v === null || String(v).trim() === '') {
    return { ok: false, missingVersion: true, reason: 'Dataset manifest is missing schemaVersion; cannot infer version safely.' };
  }
  return { ok: true, schemaVersion: String(v) };
}

export function ensureSupportedVersion(version: string, supported: string[], latest: string): SchemaCompatibilityResult {
  if (supported.includes(version)) return { ok: true, schemaVersion: version };
  // reject future/unknown
  const cmp = compareVersions(version, latest);
  if (cmp > 0) return { ok: false, schemaVersion: version, unsupportedFutureVersion: true, reason: `Unsupported future schema version ${version} (latest supported ${latest}).` };
  return { ok: false, schemaVersion: version, reason: `Unsupported schema version ${version}.` };
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10));
  const pb = b.split('.').map((n) => parseInt(n, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0; const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}
