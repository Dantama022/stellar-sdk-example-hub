import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createBackup } from '../../examples/compliance/backup-creator';
import { buildValidAuditDatasets } from '../../examples/compliance/backup-fixtures/fixtures';
import { verifyBackupBundle } from '../../examples/compliance/backup-integrity-verifier';
import { planBackup } from '../../examples/compliance/backup-planner';

describe('ISSUE-546 Backup Integrity Verifier', () => {
  const ts = '2026-12-22T12:00:00.000Z';
  let workDir: string;
  let backupRootDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-verify-test-'));
    backupRootDir = path.join(workDir, 'backups');
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('verifies a valid backup bundle as recoverable', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-ok', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'bkp-ok',
      createdAt: ts,
      backupRootDir,
    });

    const result = verifyBackupBundle(created.backupDir, ts);
    expect(result.overallStatus).toBe('verified');
    expect(result.recoverable).toBe(true);
    expect(result.issues).toHaveLength(0);
  });

  test('detects tampered backup file digest mismatch', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-tamper', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'bkp-tamper',
      createdAt: ts,
      backupRootDir,
    });

    const evidenceFile = path.join(created.backupDir, 'datasets', 'ds-evidence.json');
    const tampered = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
    tampered.records[0].network = 'PUBLIC';
    fs.writeFileSync(evidenceFile, JSON.stringify(tampered, null, 2));

    const result = verifyBackupBundle(created.backupDir, ts);
    expect(result.recoverable).toBe(false);
    expect(result.overallStatus).toBe('failed');
    expect(result.issues.some((i) => i.code === 'digest_mismatch')).toBe(true);
  });

  test('detects missing backup files and incomplete bundles', () => {
    const datasets = buildValidAuditDatasets();
    const plan = planBackup(datasets, { planId: 'plan-miss', mode: 'full', createdAt: ts });
    const created = createBackup(plan, datasets, {
      backupId: 'bkp-miss',
      createdAt: ts,
      backupRootDir,
    });

    fs.rmSync(path.join(created.backupDir, 'datasets', 'ds-policies.json'));
    const result = verifyBackupBundle(created.backupDir, ts);

    expect(result.recoverable).toBe(false);
    expect(result.issues.some((i) => i.code === 'missing_backup_file')).toBe(true);
  });
});