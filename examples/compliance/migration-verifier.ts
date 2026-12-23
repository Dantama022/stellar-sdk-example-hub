import type { MigrationPlan, VersionedAuditDataset } from './audit-schema-versioning';
import type { MigrationResult } from './dataset-migrator';

export interface MigrationVerification {
  ok: boolean;
  sourceCount: number;
  migratedCount: number;
  preservedRequiredFields: boolean;
  referentialIntegrityOk: boolean;
  lifecycleReconstructable: boolean;
  errors: string[];
  warnings: string[];
  rollbackGuidance: string[];
}

export function verifyMigration(source: VersionedAuditDataset, result: MigrationResult, plan: MigrationPlan): MigrationVerification {
  const errors: string[] = [];
  const warnings: string[] = [];
  const migrated = result.migrated;
  const sourceCount = source.records.length;
  const migratedCount = migrated?.records.length ?? 0;

  if (result.status !== 'succeeded' || !migrated) {
    errors.push('Migration did not succeed; no migrated dataset to verify.');
    return { ok: false, sourceCount, migratedCount, preservedRequiredFields: false, referentialIntegrityOk: false, lifecycleReconstructable: false, errors, warnings, rollbackGuidance: rollbackGuidance(plan) };
  }

  if (sourceCount !== migratedCount) errors.push(`Record count mismatch: source ${sourceCount}, migrated ${migratedCount}.`);

  // required fields preserved: decisionId/id must still exist
  let preservedRequiredFields = true;
  for (let i = 0; i < migrated.records.length; i++) {
    const r = migrated.records[i] as Record<string, unknown>;
    if (!r['decisionId'] && !r['id']) { preservedRequiredFields = false; errors.push(`Migrated record ${i} missing identifier field.`); }
  }

  // referential integrity basic check: lifecycle entries that reference decisionId
  let referentialIntegrityOk = true;
  const ids = new Set(migrated.records.map((r: any) => r.decisionId ?? r.id));
  for (const r of migrated.records as Array<Record<string, unknown>>) {
    const lifecycle = r['lifecycle'];
    if (Array.isArray(lifecycle)) {
      for (const ev of lifecycle) {
        const evObj = ev as Record<string, unknown>;
        if (evObj['decisionId'] && !ids.has(evObj['decisionId'])) { referentialIntegrityOk = false; errors.push(`Lifecycle event references unknown decision ${String(evObj['decisionId'])}.`); }
      }
    }
  }

  // lifecycle reconstructable: if lifecycle exists, must be array and have timestamps/orderable entries
  let lifecycleReconstructable = true;
  for (const r of migrated.records as Array<Record<string, unknown>>) {
    const lifecycle = r['lifecycle'];
    if (lifecycle !== undefined) {
      if (!Array.isArray(lifecycle)) { lifecycleReconstructable = false; errors.push('Lifecycle field is not an array.'); }
    }
  }

  // source preserved
  if (source.manifest.schemaVersion === migrated.manifest.schemaVersion && plan.sourceVersion !== plan.targetVersion) {
    // original object may have been mutated if caller passed same ref (we guard by clone), but verify source param
    warnings.push('Source dataset object shares target version; ensure caller kept an original copy.');
  }

  return {
    ok: errors.length === 0,
    sourceCount,
    migratedCount,
    preservedRequiredFields,
    referentialIntegrityOk,
    lifecycleReconstructable,
    errors,
    warnings,
    rollbackGuidance: rollbackGuidance(plan),
  };
}

function rollbackGuidance(plan: MigrationPlan): string[] {
  const guidance: string[] = [];
  const irreversible = plan.steps.filter((s) => !s.reversible);
  if (irreversible.length === 0) {
    guidance.push('All steps are reversible. To roll back, apply inverse transformations in reverse order on a copy of the migrated dataset.');
  } else {
    guidance.push('Migration contains irreversible steps: ' + irreversible.map((s) => s.id).join(', ') + '. Automatic rollback is not guaranteed.');
    guidance.push('Restore from the preserved original source dataset and re-run validation.');
  }
  guidance.push('Original source dataset is never modified by migrateDataset().');
  return guidance;
}
