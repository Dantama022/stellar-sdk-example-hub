import { planMigration } from '../../examples/compliance/migration-planner';
import { createDefaultRegistry } from '../../examples/compliance/migration-registry';
import type { VersionedAuditDataset } from '../../examples/compliance/audit-schema-versioning';

const base: VersionedAuditDataset = {
  manifest: { datasetId: 'ds-1', schemaVersion: '1.0.0', createdAt: '2026-01-01T00:00:00Z', recordCounts: { records: 1 }, serializationFormat: 'json' },
  records: [{ decisionId: 'dec-1', outcome: 'approved', transactionHash: 'abc' }],
};

describe('ISSUE-543 migration planner', () => {
  test('plans deterministic multi-step migration path', () => {
    const plan = planMigration(base, '2.0.0', createDefaultRegistry());
    expect(plan.canExecute).toBe(true);
    expect(plan.deterministicOrder).toEqual(['migrate-1.0.0-to-1.1.0', 'migrate-1.1.0-to-2.0.0']);
    expect(plan.preview.length).toBe(2);
  });
  test('detects missing migration path', () => {
    const plan = planMigration(base, '3.0.0', createDefaultRegistry());
    expect(plan.canExecute).toBe(false);
    expect(plan.missingSteps.length).toBeGreaterThan(0);
  });
  test('preview does not modify source dataset', () => {
    const copy = JSON.parse(JSON.stringify(base));
    planMigration(base, '2.0.0', createDefaultRegistry());
    expect(base).toEqual(copy);
  });
});
