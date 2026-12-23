import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from '../../examples/compliance/backup-creator';
import { buildValidAuditDatasets } from '../../examples/compliance/backup-fixtures/fixtures';
import { verifyBackupBundle } from '../../examples/compliance/backup-integrity-verifier';
import { planBackup } from '../../examples/compliance/backup-planner';
import {
  buildBackupRecoveryReport,
  formatBackupRecoveryReportJson,
  formatBackupRecoveryReportText,
} from '../../examples/compliance/backup-recovery-report';
import { restoreDatasets } from '../../examples/compliance/dataset-restorer';
import { planRecovery } from '../../examples/compliance/recovery-planner';
import { validateRestoredDatasets } from '../../examples/compliance/recovery-validator';

describe('ISSUE-546 Recovery Validator & Reporting', () => {
  const ts = '2026-12-22T12:00:00.000Z';
  let workDir: string;
  let backupRootDir: string;
  let destDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-test-'));
    backupRootDir = path.join(workDir, 'backups');
    destDir = path.join(workDir, 'restored');
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('validates restored datasets and reconstructs decision lifecycle', () => {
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
    const execution = restoreDatasets(created.bundle, rPlan, {
      backupDir: created.backupDir,
      startedAt: ts,
    });

    const validation = validateRestoredDatasets(created.bundle, destDir, {
      recoveryId: 'r1',
      validatedAt: ts,
    });

    expect(validation.valid).toBe(true);
    expect(validation.lifecycleReconstructions).toHaveLength(1);
    expect(validation.lifecycleReconstructions[0].safe).toBe(true);
    expect(validation.lifecycleReconstructions[0].finalState).toBe('closed');

    const report1 = buildBackupRecoveryReport({
      reportId: 'rpt-1',
      generatedAt: ts,
      bundle: created.bundle,
      verification,
      recoveryPlan: rPlan,
      restorationExecution: execution,
      validationResult: validation,
    });
    const report2 = buildBackupRecoveryReport({
      reportId: 'rpt-1',
      generatedAt: ts,
      bundle: created.bundle,
      verification,
      recoveryPlan: rPlan,
      restorationExecution: execution,
      validationResult: validation,
    });

    expect(formatBackupRecoveryReportJson(report1)).toBe(formatBackupRecoveryReportJson(report2));
    expect(formatBackupRecoveryReportText(report1)).toContain('off-site disaster recovery');
  });

  test('detects missing evidence references after restoration', () => {
    const datasets = buildValidAuditDatasets();
    const bPlan = planBackup(datasets, { planId: 'p2', mode: 'full', createdAt: ts });
    const created = createBackup(bPlan, datasets, { backupId: 'b2', createdAt: ts, backupRootDir });
    const verification = verifyBackupBundle(created.backupDir, ts);
    const rPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'r2',
      backupId: 'b2',
      destinationDir: destDir,
      requestedAt: ts,
      requestedBy: 'tester',
    });
    restoreDatasets(created.bundle, rPlan, { backupDir: created.backupDir, startedAt: ts });

    const evPath = path.join(destDir, 'ds-evidence.json');
    const ev = JSON.parse(fs.readFileSync(evPath, 'utf8'));
    ev.records = [];
    fs.writeFileSync(evPath, JSON.stringify(ev, null, 2));

    const validation = validateRestoredDatasets(created.bundle, destDir, {
      recoveryId: 'r2',
      validatedAt: ts,
    });

    expect(validation.valid).toBe(false);
    expect(validation.missingEvidenceRefs).toContain('ev-001');
  });
});