import { buildValidAuditDatasets } from '../../examples/compliance/backup-fixtures/fixtures';
import { planBackup } from '../../examples/compliance/backup-planner';

describe('ISSUE-546 Backup Planner', () => {
  const ts = '2026-12-22T12:00:00.000Z';

  test('plans full backup in dependency order', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-full', mode: 'full', createdAt: ts });

    expect(plan.canProceed).toBe(true);
    expect(plan.items).toHaveLength(datasets.length);

    const indexOf = (id: string) => plan.items.findIndex((i) => i.datasetId === id);
    expect(indexOf('ds-schemas')).toBeLessThan(indexOf('ds-transforms'));
    expect(indexOf('ds-transforms')).toBeLessThan(indexOf('ds-evidence'));
    expect(indexOf('ds-evidence')).toBeLessThan(indexOf('ds-decisions'));
    expect(indexOf('ds-decisions')).toBeLessThan(indexOf('ds-lifecycle'));
  });

  test('discovers transitive dependencies for selected-dataset backup', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, {
      planId: 'plan-selected',
      mode: 'selected',
      selectedDatasetIds: ['ds-lifecycle'],
      createdAt: ts,
    });

    expect(plan.canProceed).toBe(true);
    const ids = plan.items.map((i) => i.datasetId);
    expect(ids).toContain('ds-decisions');
    expect(ids).toContain('ds-evidence');
    expect(ids).toContain('ds-policies');
    expect(ids).toContain('ds-schemas');
    expect(ids).toContain('ds-transforms');
  });

  test('detects missing dependencies and version mismatches', () => {
    const datasets = buildValidAuditDatasets().filter((d) => d.datasetId !== 'ds-policies');
    const schemaDs = datasets.find((d) => d.datasetId === 'ds-schemas')!;
    schemaDs.datasetVersion = '2.0.0';

    const plan = planBackup(datasets, {
      planId: 'plan-broken',
      mode: 'selected',
      selectedDatasetIds: ['ds-decisions'],
      createdAt: ts,
    });

    expect(plan.canProceed).toBe(false);
    expect(plan.missingDependencies.some((d) => d.datasetId === 'ds-policies')).toBe(true);
    expect(plan.versionMismatches.length).toBeGreaterThan(0);
  });
});