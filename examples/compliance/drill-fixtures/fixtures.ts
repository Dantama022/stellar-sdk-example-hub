/**
 * Isolated offline fixtures for ISSUE-548 recovery drill execution and tests.
 * Creates temporary source, valid backup, incomplete backup, restore, and checkpoint paths.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from '../backup-creator';
import { buildValidAuditDatasets, writeDatasetsToDirectory } from '../backup-fixtures/fixtures';
import { ComplianceDataset } from '../backup-recovery-types';
import { planBackup } from '../backup-planner';
import { StorageLocationRecord } from '../dr-readiness-types';

export interface DrillFixtureWorkspace {
  root: string;
  sourceDir: string;
  backupRootDir: string;
  validBackupDir: string;
  incompleteBackupDir: string;
  destinationDir: string;
  checkpointDir: string;
  backupId: string;
  incompleteBackupId: string;
  datasets: ComplianceDataset[];
  storageLocations: StorageLocationRecord[];
  backupCreatedAt: string;
  drillStartedAt: string;
  cleanup: () => void;
}

export function createDrillFixtureWorkspace(
  prefix = 'stellar-drill-fixture-',
): DrillFixtureWorkspace {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const sourceDir = path.join(root, 'source');
  const backupRootDir = path.join(root, 'backups');
  const destinationDir = path.join(root, 'sandbox-restore');
  const checkpointDir = path.join(root, 'checkpoints');
  const backupCreatedAt = '2026-12-22T12:00:00.000Z';
  const drillStartedAt = '2026-12-22T12:15:00.000Z';
  const backupId = 'bkp-drill-valid-001';
  const incompleteBackupId = 'bkp-drill-incomplete-001';

  const datasets = buildValidAuditDatasets();
  writeDatasetsToDirectory(sourceDir, datasets);

  const fullPlan = planBackup(datasets, {
    planId: 'plan-drill-valid',
    mode: 'full',
    createdAt: backupCreatedAt,
  });
  const validBackup = createBackup(fullPlan, datasets, {
    backupId,
    createdAt: backupCreatedAt,
    sourceDir,
    backupRootDir,
  });
  const incompleteBackup = createBackup(fullPlan, datasets, {
    backupId: incompleteBackupId,
    createdAt: backupCreatedAt,
    sourceDir,
    backupRootDir,
    omitDatasetIds: ['ds-policies'],
  });

  const storageLocations: StorageLocationRecord[] = [
    {
      locationId: 'loc-drill-local',
      backupId,
      pathOrUri: validBackup.backupDir,
      failureDomain: 'rack-a',
      isOffSite: false,
      immutable: true,
      verifiedAccessible: true,
      recordedAt: drillStartedAt,
    },
    {
      locationId: 'loc-drill-offsite',
      backupId,
      pathOrUri: `s3://synthetic-drill-bucket/${backupId}`,
      failureDomain: 'region-secondary',
      isOffSite: true,
      immutable: true,
      verifiedAccessible: true,
      recordedAt: drillStartedAt,
    },
  ];

  return {
    root,
    sourceDir,
    backupRootDir,
    validBackupDir: validBackup.backupDir,
    incompleteBackupDir: incompleteBackup.backupDir,
    destinationDir,
    checkpointDir,
    backupId,
    incompleteBackupId,
    datasets,
    storageLocations,
    backupCreatedAt,
    drillStartedAt,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}