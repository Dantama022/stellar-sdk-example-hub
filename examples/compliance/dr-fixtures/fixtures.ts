/**
 * Synthetic offline fixtures for ISSUE-547 DR readiness assessment scenarios.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createBackup } from '../backup-creator';
import { buildValidAuditDatasets, writeDatasetsToDirectory } from '../backup-fixtures/fixtures';
import { verifyBackupBundle } from '../backup-integrity-verifier';
import { planBackup } from '../backup-planner';
import { restoreDatasets } from '../dataset-restorer';
import { buildDefaultDrPolicy } from '../dr-readiness-evaluator';
import {
  BackupInventoryEntry,
  DrEvaluationInput,
  MeasuredRecoveryTiming,
  StorageLocationRecord,
  timingFromRestorationExecution,
} from '../dr-readiness-types';
import { planRecovery } from '../recovery-planner';
import { validateRestoredDatasets } from '../recovery-validator';

export interface DrScenarioBundle {
  input: DrEvaluationInput;
  cleanup: () => void;
}

function makeTempWorkspace(prefix: string): {
  root: string;
  sourceDir: string;
  backupRootDir: string;
  restoreDir: string;
} {
  const root = fs.mkdtempSync(path.join(require('os').tmpdir(), prefix));
  return {
    root,
    sourceDir: path.join(root, 'source'),
    backupRootDir: path.join(root, 'backups'),
    restoreDir: path.join(root, 'restored'),
  };
}

/** Fully compliant scenario: fresh verified backups, measured RTO, two failure domains. */
export function buildHealthyDrScenario(evaluatedAt = '2026-12-22T12:30:00.000Z'): DrScenarioBundle {
  const ws = makeTempWorkspace('dr-healthy-');
  const backupAt = '2026-12-22T12:00:00.000Z';
  const datasets = buildValidAuditDatasets();
  writeDatasetsToDirectory(ws.sourceDir, datasets);

  const plan = planBackup(datasets, { planId: 'plan-healthy', mode: 'full', createdAt: backupAt });
  const created = createBackup(plan, datasets, {
    backupId: 'bkp-healthy-001',
    createdAt: backupAt,
    sourceDir: ws.sourceDir,
    backupRootDir: ws.backupRootDir,
  });
  const verification = verifyBackupBundle(created.backupDir, evaluatedAt);
  const recoveryPlan = planRecovery(created.bundle, verification, {
    recoveryId: 'rec-healthy-001',
    backupId: created.backupId,
    destinationDir: ws.restoreDir,
    requestedAt: '2026-12-22T12:05:00.000Z',
    requestedBy: 'dr-tester',
  });
  const execution = restoreDatasets(created.bundle, recoveryPlan, {
    backupDir: created.backupDir,
    sourceDir: ws.sourceDir,
    startedAt: '2026-12-22T12:05:00.000Z',
    completedAt: '2026-12-22T12:05:25.000Z',
  });
  const validation = validateRestoredDatasets(created.bundle, ws.restoreDir, {
    recoveryId: 'rec-healthy-001',
    validatedAt: '2026-12-22T12:05:30.000Z',
  });

  const timing: MeasuredRecoveryTiming = timingFromRestorationExecution(
    'timing-healthy-001',
    execution,
    validation,
  );

  const storageLocations: StorageLocationRecord[] = [
    {
      locationId: 'loc-primary',
      backupId: created.backupId,
      pathOrUri: created.backupDir,
      failureDomain: 'rack-a',
      isOffSite: false,
      immutable: true,
      verifiedAccessible: true,
      recordedAt: evaluatedAt,
    },
    {
      locationId: 'loc-offsite-sim',
      backupId: created.backupId,
      pathOrUri: 's3://synthetic-dr-bucket/bkp-healthy-001',
      failureDomain: 'region-secondary',
      region: 'eu-west-synthetic',
      isOffSite: true,
      immutable: true,
      verifiedAccessible: true,
      recordedAt: evaluatedAt,
    },
  ];

  const backups: BackupInventoryEntry[] = [
    { bundle: created.bundle, verification, backupDir: created.backupDir },
  ];

  return {
    input: {
      reportId: 'dr-rpt-healthy-001',
      evaluatedAt,
      inventory: datasets,
      backups,
      storageLocations,
      recoveryTimings: [timing],
      sourceDirs: [ws.sourceDir],
      policy: buildDefaultDrPolicy(),
    },
    cleanup: () => fs.rmSync(ws.root, { recursive: true, force: true }),
  };
}

/** Stale verified backup plus newer tampered backup that must be rejected. */
export function buildStaleBackupDrScenario(
  evaluatedAt = '2026-12-22T15:00:00.000Z',
): DrScenarioBundle {
  const ws = makeTempWorkspace('dr-stale-');
  const oldAt = '2026-12-22T10:00:00.000Z';
  const badAt = '2026-12-22T14:50:00.000Z';
  const datasets = buildValidAuditDatasets();
  writeDatasetsToDirectory(ws.sourceDir, datasets);

  const oldPlan = planBackup(datasets, { planId: 'plan-old', mode: 'full', createdAt: oldAt });
  const oldBackup = createBackup(oldPlan, datasets, {
    backupId: 'bkp-old-verified',
    createdAt: oldAt,
    sourceDir: ws.sourceDir,
    backupRootDir: ws.backupRootDir,
  });
  const oldVerification = verifyBackupBundle(oldBackup.backupDir, evaluatedAt);

  const badPlan = planBackup(datasets, { planId: 'plan-bad', mode: 'full', createdAt: badAt });
  const badBackup = createBackup(badPlan, datasets, {
    backupId: 'bkp-new-tampered',
    createdAt: badAt,
    sourceDir: ws.sourceDir,
    backupRootDir: ws.backupRootDir,
  });
  const tamperPath = path.join(badBackup.backupDir, 'datasets', 'ds-decisions.json');
  const parsed = JSON.parse(fs.readFileSync(tamperPath, 'utf8'));
  parsed.records[0].outcome = 'rejected';
  fs.writeFileSync(tamperPath, JSON.stringify(parsed, null, 2));
  const badVerification = verifyBackupBundle(badBackup.backupDir, evaluatedAt);

  return {
    input: {
      reportId: 'dr-rpt-stale-001',
      evaluatedAt,
      inventory: datasets,
      backups: [
        { bundle: oldBackup.bundle, verification: oldVerification, backupDir: oldBackup.backupDir },
        { bundle: badBackup.bundle, verification: badVerification, backupDir: badBackup.backupDir },
      ],
      storageLocations: [
        {
          locationId: 'loc-local-only',
          backupId: oldBackup.backupId,
          pathOrUri: oldBackup.backupDir,
          failureDomain: 'rack-a',
          isOffSite: false,
          immutable: false,
          verifiedAccessible: true,
          recordedAt: evaluatedAt,
        },
      ],
      recoveryTimings: [],
      sourceDirs: [ws.sourceDir],
      policy: buildDefaultDrPolicy(),
    },
    cleanup: () => fs.rmSync(ws.root, { recursive: true, force: true }),
  };
}

/** Valid fresh backups, but only simulated RTO estimate (must report `unverified`). */
export function buildUnverifiedRtoScenario(
  evaluatedAt = '2026-12-22T12:20:00.000Z',
): DrScenarioBundle {
  const healthy = buildHealthyDrScenario(evaluatedAt);
  const simulatedTimings: MeasuredRecoveryTiming[] = [
    {
      timingId: 'sim-rto-001',
      backupId: healthy.input.backups[0].bundle.backupId,
      datasetIds: healthy.input.inventory.map((d) => d.datasetId),
      startedAt: '2026-12-22T12:05:00.000Z',
      completedAt: '2026-12-22T12:06:00.000Z',
      restorationDurationSeconds: 55,
      validationDurationSeconds: 5,
      totalRecoverySeconds: 60,
      evidenceSource: 'simulated_estimate',
      succeeded: true,
      notes: 'Spreadsheet estimate only; no actual restore executed.',
    },
  ];
  return {
    input: {
      ...healthy.input,
      reportId: 'dr-rpt-unverified-rto-001',
      recoveryTimings: simulatedTimings,
    },
    cleanup: healthy.cleanup,
  };
}