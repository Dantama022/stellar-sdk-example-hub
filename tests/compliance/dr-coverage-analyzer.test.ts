import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from '../../examples/compliance/backup-creator';
import { buildValidAuditDatasets } from '../../examples/compliance/backup-fixtures/fixtures';
import { verifyBackupBundle } from '../../examples/compliance/backup-integrity-verifier';
import { planBackup } from '../../examples/compliance/backup-planner';
import { analyzeBackupCoverage } from '../../examples/compliance/dr-coverage-analyzer';
import { buildDefaultDrPolicy } from '../../examples/compliance/dr-readiness-evaluator';

describe('ISSUE-547 DR Coverage Analyzer', () => {
  const ts = '2026-12-22T12:00:00.000Z';
  let workDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-cov-test-'));
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('reports 100% dependency-complete coverage for a complete verified backup', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'p1', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'b1',
      createdAt: ts,
      backupRootDir: workDir,
    });
    const verification = verifyBackupBundle(created.backupDir, ts);

    const cov = analyzeBackupCoverage(
      datasets,
      [{ bundle: created.bundle, verification, backupDir: created.backupDir }],
      buildDefaultDrPolicy(),
    );

    expect(cov.verifiedCoverageRatio).toBe(1);
    expect(cov.dependencyCompleteDatasets).toBe(datasets.length);
    expect(cov.gaps).toHaveLength(0);
  });

  test('flags uncovered and unverified-only datasets when backup is incomplete', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'p2', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'b2',
      createdAt: ts,
      backupRootDir: workDir,
      omitDatasetIds: ['ds-policies'],
    });
    const verification = verifyBackupBundle(created.backupDir, ts);

    const cov = analyzeBackupCoverage(
      datasets,
      [{ bundle: created.bundle, verification, backupDir: created.backupDir }],
      buildDefaultDrPolicy(),
    );

    expect(cov.uncoveredDatasetIds).toContain('ds-policies');
    expect(cov.unverifiedOnlyDatasetIds).toContain('ds-decisions');
    expect(cov.criticalDatasetsFullyCovered).toBe(0);
  });
});