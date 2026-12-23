import { planMigration } from '../../examples/compliance/migration-planner';
import { migrateDataset } from '../../examples/compliance/dataset-migrator';
import { verifyMigration } from '../../examples/compliance/migration-verifier';
import { createDefaultRegistry } from '../../examples/compliance/migration-registry';
import { buildMigrationReport } from '../../examples/compliance/migration-report';
import type { VersionedAuditDataset } from '../../examples/compliance/audit-schema-versioning';

describe('ISSUE-543 migration verifier/report', () => {
  test('verifies migrated dataset and builds report', () => {
    const base: VersionedAuditDataset = {
      manifest: { datasetId: 'ds-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCounts: { records: 1 }, serializationFormat: 'json' },
      records: [{ decisionId: 'dec-1', outcome: 'approved', transactionHash: 'abc', network: 'testnet' }],
    };
    const plan = planMigration(base, '2.0.0', createDefaultRegistry());
    const result = migrateDataset(base, plan);
    const verification = verifyMigration(base, result, plan);
    expect(verification.ok).toBe(true);
    expect(verification.preservedRequiredFields).toBe(true);
    expect(verification.lifecycleReconstructable).toBe(true);
    const report = buildMigrationReport(plan, result, '2026-01-03T00:00:00Z');
    expect(report.status).toBe('succeeded');
    expect(report.outputDatasetId).toBe('ds-1');
    expect(report.limitations.length).toBeGreaterThan(0);
  });

  test('reports irreversible rollback guidance', () => {
    const base: VersionedAuditDataset = {
      manifest: { datasetId: 'ds-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCounts: { records: 1 }, serializationFormat: 'json' },
      records: [{ decisionId: 'dec-1', outcome: 'approved', transactionHash: 'abc', network: 'testnet' }],
    };
    const plan = planMigration(base, '2.0.0', createDefaultRegistry());
    const result = migrateDataset(base, plan);
    const verification = verifyMigration(base, result, plan);
    expect(verification.rollbackGuidance.join(' ')).toMatch(/irreversible/i);
  });
});
