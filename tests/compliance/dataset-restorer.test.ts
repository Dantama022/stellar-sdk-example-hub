import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from '../../examples/compliance/backup-creator';
import { buildValidAuditDatasets } from '../../examples/compliance/backup-fixtures/fixtures';
import { verifyBackupBundle } from '../../examples/compliance/backup-integrity-verifier';
import { planBackup } from '../../examples/compliance/backup-planner';
import {
  UnsafeRestoreDestinationError,
  restoreDatasets,
} from '../../examples/compliance/dataset-restorer';
import { planRecovery } from '../../examples/compliance/recovery-planner';

describe('ISSUE-546 Dataset Restorer', () => {
  const ts = '2026-12-22T12:00:00.000Z';
  let workDir: string;
  let backupRootDir: string;
  let destDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restorer-test-'));
    backupRootDir = path.join(workDir, 'backups');
    destDir = path.join(workDir, 'restored');
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('restores datasets in dependency order and verifies digests', () => {
    const datasets = buildValidAuditDatasets();
    const bPlan = planBackup(datasets, { planId: 'p1', mode: 'full', createdAt: ts });
    const created = createBackup(bPlan, datasets, { backupId: 'b1', createdAt: ts, backupRootDir });
    const verification = verifyBackupBundle(created.backupDir, ts);
    const rPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'r1',
      backupId: 'b1',
      destinationDir: destDir,
      requestedAt: ts,
      requestedBy: 'tester',
    });

    const result = restoreDatasets(created.bundle, rPlan, {
      backupDir: created.backupDir,
      startedAt: ts,
    });

    expect(result.status).toBe('completed');
    expect(result.restoredDatasetIds).toHaveLength(datasets.length);
    expect(result.operations.every((op) => op.digestVerified)).toBe(true);
  });

  test('halts safely when a required dependency is missing from backup', () => {
    const datasets = buildValidAuditDatasets();
    const bPlan = planBackup(datasets, { planId: 'p2', mode: 'full', createdAt: ts });
    const created = createBackup(bPlan, datasets, {
      backupId: 'b2',
      createdAt: ts,
      backupRootDir,
      omitDatasetIds: ['ds-evidence'],
    });
    const verification = verifyBackupBundle(created.backupDir, ts);
    const rPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'r2',
      backupId: 'b2',
      destinationDir: destDir,
      requestedAt: ts,
      requestedBy: 'tester',
    });

    const result = restoreDatasets(created.bundle, rPlan, {
      backupDir: created.backupDir,
      startedAt: ts,
    });

    expect(result.status).toBe('halted_missing_dependency');
    expect(result.restoredDatasetIds).toHaveLength(0);
  });

  test('rejects destination overlapping backup directory', () => {
    const datasets = buildValidAuditDatasets();
    const bPlan = planBackup(datasets, { planId: 'p3', mode: 'full', createdAt: ts });
    const created = createBackup(bPlan, datasets, { backupId: 'b3', createdAt: ts, backupRootDir });
    const verification = verifyBackupBundle(created.backupDir, ts);
    const rPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'r3',
      backupId: 'b3',
      destinationDir: created.backupDir,
      requestedAt: ts,
      requestedBy: 'tester',
    });

    expect(() =>
      restoreDatasets(created.bundle, rPlan, {
        backupDir: created.backupDir,
        startedAt: ts,
      }),
    ).toThrow(UnsafeRestoreDestinationError);
  });
});