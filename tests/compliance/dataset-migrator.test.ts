import { planMigration } from '../../examples/compliance/migration-planner';
import { migrateDataset } from '../../examples/compliance/dataset-migrator';
import { createDefaultRegistry, MigrationRegistry } from '../../examples/compliance/migration-registry';
import type { VersionedAuditDataset } from '../../examples/compliance/audit-schema-versioning';

const base: VersionedAuditDataset = {
  manifest: { datasetId: 'ds-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCounts: { records: 1 }, serializationFormat: 'json' },
  records: [{ decisionId: 'dec-1', outcome: 'approved', transactionHash: 'abc', network: 'testnet' }],
};

describe('ISSUE-543 dataset migrator', () => {
  test('migrates successfully and preserves original dataset', () => {
    const original = JSON.parse(JSON.stringify(base));
    const plan = planMigration(base, '2.0.0', createDefaultRegistry());
    const result = migrateDataset(base, plan, () => '2026-01-02T00:00:00Z');
    expect(result.status).toBe('succeeded');
    expect(result.migrated?.manifest.schemaVersion).toBe('2.0.0');
    expect(result.source).toEqual(original);
    expect(base).toEqual(original);
    expect((result.migrated?.records[0] as any).transactionRef.transactionHash).toBe('abc');
  });

  test('failed migration does not produce successful status', () => {
    const reg = new MigrationRegistry();
    reg.register({
      id: 'bad', fromVersion: '1.0.0', toVersion: '2.0.0', description: 'bad', reversible: false,
      transform: () => { throw new Error('boom'); },
    });
    const plan = { sourceVersion: '1.0.0', targetVersion: '2.0.0', steps: reg.list(), deterministicOrder: ['bad'], missingSteps: [], conflictingDefinitions: [], preview: [], canExecute: true };
    const result = migrateDataset(base, plan);
    expect(result.status).toBe('failed');
    expect(result.migrated).toBeUndefined();
    expect(result.executed[0].status).toBe('failed');
  });
});
