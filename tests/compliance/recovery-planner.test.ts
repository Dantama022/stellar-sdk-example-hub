import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from '../../examples/compliance/backup-creator';
import { buildValidAuditDatasets } from '../../examples/compliance/backup-fixtures/fixtures';
import { verifyBackupBundle } from '../../examples/compliance/backup-integrity-verifier';
import { planBackup } from '../../examples/compliance/backup-planner';
import { planRecovery } from '../../examples/compliance/recovery-planner';

describe('ISSUE-546 Recovery Planner', () => {
  const ts = '2026-12-22T12:00:00.000Z';
  let workDir: string;
  let backupRootDir: string;
  let destDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-plan-test-'));
    backupRootDir = path.join(workDir, 'backups');
    destDir = path.join(workDir, 'restore');
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('produces ready recovery plan with ordered steps', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'p1', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, { backupId: 'b1', createdAt: ts, backupRootDir });
    const verification = verifyBackupBundle(created.backupDir, ts);

    const recPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'r1',
      backupId: 'b1',
      targetDatasetIds: ['ds-lifecycle'],
      destinationDir: destDir,
      requestedAt: ts,
      requestedBy: 'tester',
    });

    expect(recPlan.readinessStatus).toBe('ready');
    const idx = (id: string) => recPlan.steps.findIndex((s) => s.datasetId === id);
    expect(idx('ds-decisions')).toBeLessThan(idx('ds-lifecycle'));
  });

  test('flags destination conflicts and blocks missing dependencies', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'p2', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'b2',
      createdAt: ts,
      backupRootDir,
      omitDatasetIds: ['ds-policies'],
    });
    const verification = verifyBackupBundle(created.backupDir, ts);

    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, 'ds-evidence.json'), '{}');

    const recPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'r2',
      backupId: 'b2',
      destinationDir: destDir,
      requestedAt: ts,
      requestedBy: 'tester',
    });

    expect(recPlan.readinessStatus).toBe('blocked');
    expect(recPlan.missingComponents).toContain('ds-policies');
    expect(recPlan.conflicts.length).toBe(1);
  });
});