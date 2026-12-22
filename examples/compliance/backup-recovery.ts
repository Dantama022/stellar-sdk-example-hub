/**
 * Runnable demo for ISSUE-546: compliance audit dataset backup planning,
 * creation, corruption detection, recovery planning, restoration, and validation.
 *
 * Run: npx ts-node examples/compliance/backup-recovery.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from './backup-creator';
import { buildValidAuditDatasets, writeDatasetsToDirectory } from './backup-fixtures/fixtures';
import { verifyBackupBundle } from './backup-integrity-verifier';
import { planBackup } from './backup-planner';
import {
  buildBackupRecoveryReport,
  formatBackupRecoveryReportText,
} from './backup-recovery-report';
import { restoreDatasets } from './dataset-restorer';
import { planRecovery } from './recovery-planner';
import { validateRestoredDatasets } from './recovery-validator';

export function runBackupRecoveryDemo(): string {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellar-compliance-backup-'));
  const sourceDir = path.join(workDir, 'source');
  const backupRootDir = path.join(workDir, 'backups');
  const restoreDir = path.join(workDir, 'restored');
  const ts = '2026-12-22T12:00:00.000Z';

  try {
    const datasets = buildValidAuditDatasets();
    writeDatasetsToDirectory(sourceDir, datasets);

    // 1. Full backup plan & creation.
    const plan = planBackup(datasets, { planId: 'plan-full-001', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'bkp-valid-001',
      createdAt: ts,
      sourceDir,
      backupRootDir,
    });

    // 2. Verify valid backup.
    const verification = verifyBackupBundle(created.backupDir, ts);

    // 3. Plan and execute controlled restoration into a separate destination.
    const recoveryPlan = planRecovery(created.bundle, verification, {
      recoveryId: 'rec-001',
      backupId: created.backupId,
      destinationDir: restoreDir,
      requestedAt: ts,
      requestedBy: 'ops-analyst-demo',
    });
    const restoration = restoreDatasets(created.bundle, recoveryPlan, {
      backupDir: created.backupDir,
      sourceDir,
      startedAt: ts,
    });

    // 4. Verify structural, referential, provenance, and lifecycle consistency.
    const validation = validateRestoredDatasets(created.bundle, restoreDir, {
      recoveryId: 'rec-001',
      validatedAt: ts,
    });

    // 5. Produce report.
    const report = buildBackupRecoveryReport({
      reportId: 'rpt-backup-recovery-001',
      generatedAt: ts,
      bundle: created.bundle,
      verification,
      recoveryPlan,
      restorationExecution: restoration,
      validationResult: validation,
    });

    return formatBackupRecoveryReportText(report);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  console.log(runBackupRecoveryDemo());
}