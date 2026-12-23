import type { MigrationPlan, MigrationReport } from './audit-schema-versioning';
import type { MigrationResult } from './dataset-migrator';
import { verifyMigration } from './migration-verifier';

export function buildMigrationReport(
  plan: MigrationPlan,
  result: MigrationResult,
  now = '1970-01-01T00:00:00.000Z',
): MigrationReport {
  const verification = verifyMigration(result.source, result, plan);
  const before = { ok: true, errors: [] as string[] };
  const after = { ok: verification.ok, errors: verification.errors };

  return {
    generatedAt: now,
    sourceVersion: plan.sourceVersion,
    targetVersion: plan.targetVersion,
    plan: { steps: plan.deterministicOrder, missingSteps: plan.missingSteps, conflicts: plan.conflictingDefinitions },
    executed: result.executed,
    validation: { before, after },
    dataIntegrity: {
      sourceCount: verification.sourceCount,
      migratedCount: verification.migratedCount,
      preservedRequiredFields: verification.preservedRequiredFields,
      referentialIntegrityOk: verification.referentialIntegrityOk,
      lifecycleReconstructable: verification.lifecycleReconstructable,
    },
    warnings: verification.warnings,
    limitations: [
      'Application-level schema migration only; no on-chain mutation or verification.',
      'Irreversible migrations cannot be automatically rolled back.',
      'Original source dataset is preserved by cloning before migration.',
    ],
    outputDatasetId: result.migrated?.manifest.datasetId,
    status: result.status === 'succeeded' ? 'succeeded' : 'failed',
    failure: result.failure,
  };
}

export function renderMigrationReportText(report: MigrationReport): string {
  const lines = [
    '# Audit Dataset Migration Report',
    `Generated: ${report.generatedAt}`,
    `Source: ${report.sourceVersion} -> Target: ${report.targetVersion}`,
    `Status: ${report.status}`,
    `Steps: ${report.plan.steps.join(', ') || '(none)'}`,
    `Failures: ${report.failure ?? 'none'}`,
  ];
  return lines.join('\n');
}
