import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  BackupExistsError,
  UnsafeBackupDestinationError,
  createBackup,
} from '../../examples/compliance/backup-creator';
import {
  buildValidAuditDatasets,
  writeDatasetsToDirectory,
} from '../../examples/compliance/backup-fixtures/fixtures';
import { planBackup } from '../../examples/compliance/backup-planner';

describe('ISSUE-546 Backup Creator', () => {
  const ts = '2026-12-22T12:00:00.000Z';
  let workDir: string;
  let sourceDir: string;
  let backupRootDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-creator-test-'));
    sourceDir = path.join(workDir, 'source');
    backupRootDir = path.join(workDir, 'backups');
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('creates deterministic backup manifests and preserves source data', () => {
    const datasets = buildValidAuditDatasets();
    writeDatasetsToDirectory(sourceDir, datasets);
    const sourceBefore = fs.readdirSync(sourceDir).sort();

    const plan = planBackup(datasets, { planId: 'plan-1', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'bkp-1',
      createdAt: ts,
      sourceDir,
      backupRootDir,
    });

    expect(created.bundle.backupStatus).toBe('complete');
    expect(created.records).toHaveLength(datasets.length);
    expect(fs.existsSync(created.manifestPath)).toBe(true);
    expect(fs.readdirSync(sourceDir).sort()).toEqual(sourceBefore);
  });

  test('refuses to overwrite existing backup without explicit confirmation', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-1', mode: 'full', createdAt: ts });
    createBackup(plan, datasets, { backupId: 'bkp-dup', createdAt: ts, backupRootDir });

    expect(() =>
      createBackup(plan, datasets, { backupId: 'bkp-dup', createdAt: ts, backupRootDir }),
    ).toThrow(BackupExistsError);

    const replaced = createBackup(plan, datasets, {
      backupId: 'bkp-dup',
      createdAt: ts,
      backupRootDir,
      overwrite: true,
    });
    expect(replaced.bundle.backupStatus).toBe('complete');
  });

  test('marks backup incomplete when planned datasets are omitted', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-1', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'bkp-inc',
      createdAt: ts,
      backupRootDir,
      omitDatasetIds: ['ds-evidence'],
    });

    expect(created.incomplete).toBe(true);
    expect(created.bundle.backupStatus).toBe('incomplete');
    expect(created.bundle.missingDatasetIds).toContain('ds-evidence');
  });

  test('rejects backup destination overlapping source directory', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-1', mode: 'full', createdAt: ts });

    expect(() =>
      createBackup(plan, datasets, {
        backupId: 'nested',
        createdAt: ts,
        sourceDir,
        backupRootDir: sourceDir,
      }),
    ).toThrow(UnsafeBackupDestinationError);
  });
});