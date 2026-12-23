import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  SANDBOX_MARKER_FILE,
  evaluateDrillSafety,
  isSafeCleanupTarget,
} from '../../examples/compliance/drill-safety-guard';
import { buildDefaultSafetyPolicy } from '../../examples/compliance/drill-types';

describe('ISSUE-548 Drill Safety Guard', () => {
  const ts = '2026-12-22T12:15:00.000Z';
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'drill-safety-test-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('passes when paths are isolated under temp sandbox and operator is authorized', () => {
    const evaluation = evaluateDrillSafety({
      evaluatedAt: ts,
      mode: 'full_execution',
      backupDir: path.join(root, 'backup'),
      sourceDir: path.join(root, 'source'),
      destinationDir: path.join(root, 'dest'),
      checkpointDir: path.join(root, 'checkpoints'),
      authorizedBy: 'alice',
      authorizationTicket: 'CHG-101',
      policy: buildDefaultSafetyPolicy(),
    });

    expect(evaluation.safeToProceed).toBe(true);
    expect(evaluation.blockingReasons).toHaveLength(0);
  });

  test('blocks overlap with source, backup, or forbidden paths', () => {
    const sourceDir = path.join(root, 'source');
    const backupDir = path.join(root, 'backup');
    const evaluation = evaluateDrillSafety({
      evaluatedAt: ts,
      mode: 'full_execution',
      backupDir,
      sourceDir,
      destinationDir: path.join(sourceDir, 'nested'),
      checkpointDir: path.join(root, 'checkpoints'),
      authorizedBy: 'alice',
      policy: {
        ...buildDefaultSafetyPolicy(),
        forbiddenPaths: [path.join(root, 'checkpoints')],
      },
    });

    expect(evaluation.safeToProceed).toBe(false);
    expect(evaluation.checks.find((c) => c.code === 'source_isolation')?.passed).toBe(false);
    expect(evaluation.checks.find((c) => c.code === 'forbidden_path')?.passed).toBe(false);
  });

  test('blocks non-empty destination when overwrite is disabled and missing authorization', () => {
    const destDir = path.join(root, 'existing');
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, SANDBOX_MARKER_FILE), 'sandbox');
    fs.writeFileSync(path.join(destDir, 'data.json'), '{}');

    const evaluation = evaluateDrillSafety({
      evaluatedAt: ts,
      mode: 'full_execution',
      backupDir: path.join(root, 'backup'),
      destinationDir: destDir,
      checkpointDir: path.join(root, 'checkpoints'),
      policy: buildDefaultSafetyPolicy(),
    });

    expect(evaluation.safeToProceed).toBe(false);
    expect(evaluation.checks.find((c) => c.code === 'authorization')?.passed).toBe(false);
    expect(evaluation.checks.find((c) => c.code === 'overwrite_policy')?.passed).toBe(false);
  });

  test('refuses unsafe cleanup targets overlapping protected directories', () => {
    const backupDir = path.join(root, 'backup');
    const destDir = path.join(root, 'dest');

    expect(isSafeCleanupTarget(root, [backupDir])).toBe(false);
    expect(isSafeCleanupTarget(backupDir, [backupDir])).toBe(false);
    expect(isSafeCleanupTarget(destDir, [backupDir])).toBe(true);
  });
});