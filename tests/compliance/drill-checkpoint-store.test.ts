import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  CheckpointIntegrityError,
  deleteDrillCheckpoint,
  listDrillCheckpoints,
  loadDrillCheckpoint,
  saveDrillCheckpoint,
} from '../../examples/compliance/drill-checkpoint-store';

describe('ISSUE-548 Drill Checkpoint Store', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drill-ckpt-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('saves, verifies, lists, and deletes a checkpoint cleanly', () => {
    const saved = saveDrillCheckpoint(dir, {
      checkpointVersion: '1.0.0',
      drillId: 'drill-001',
      scenarioId: 'scenario-full-restore-happy',
      backupId: 'bkp-1',
      backupDir: path.join(dir, 'backup'),
      destinationDir: path.join(dir, 'dest'),
      completedPhases: ['preflight_safety', 'backup_verification'],
      lastCompletedPhase: 'backup_verification',
      nextPhase: 'recovery_planning',
      lastTimestamp: '2026-12-22T12:15:10.000Z',
      steps: [],
      savedAt: '2026-12-22T12:15:10.000Z',
    });

    expect(fs.existsSync(saved.filePath)).toBe(true);

    const loaded = loadDrillCheckpoint(dir, 'drill-001');
    expect(loaded).not.toBeNull();
    expect(loaded?.checkpointDigest).toBe(saved.checkpoint.checkpointDigest);

    const all = listDrillCheckpoints(dir);
    expect(all).toHaveLength(1);
    expect(deleteDrillCheckpoint(dir, 'drill-001')).toBe(true);
    expect(loadDrillCheckpoint(dir, 'drill-001')).toBeNull();
  });

  test('throws CheckpointIntegrityError when persisted checkpoint is tampered', () => {
    const saved = saveDrillCheckpoint(dir, {
      checkpointVersion: '1.0.0',
      drillId: 'drill-tamper',
      scenarioId: 'scenario-full-restore-happy',
      backupId: 'bkp-1',
      backupDir: path.join(dir, 'backup'),
      destinationDir: path.join(dir, 'dest'),
      completedPhases: ['preflight_safety'],
      lastCompletedPhase: 'preflight_safety',
      nextPhase: 'backup_verification',
      lastTimestamp: '2026-12-22T12:15:05.000Z',
      steps: [],
      savedAt: '2026-12-22T12:15:05.000Z',
    });

    const parsed = JSON.parse(fs.readFileSync(saved.filePath, 'utf8'));
    parsed.lastCompletedPhase = 'cleanup';
    fs.writeFileSync(saved.filePath, JSON.stringify(parsed, null, 2));

    expect(() => loadDrillCheckpoint(dir, 'drill-tamper')).toThrow(CheckpointIntegrityError);
  });
});