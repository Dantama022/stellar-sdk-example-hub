/**
 * Atomic, SHA-256 verified checkpoint persistence enabling safe resumption
 * of interrupted recovery drills (ISSUE-548).
 */
import * as fs from 'fs';
import * as path from 'path';
import { DrillCheckpoint, computeCheckpointDigest } from './drill-types';

export class CheckpointIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckpointIntegrityError';
  }
}

function checkpointFileName(drillId: string): string {
  const safe = drillId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${safe}.checkpoint.json`;
}

export function getCheckpointPath(checkpointDir: string, drillId: string): string {
  return path.join(path.resolve(checkpointDir), checkpointFileName(drillId));
}

/**
 * Computes a SHA-256 digest over checkpoint fields and writes it atomically
 * via a sibling temporary file + rename.
 */
export function saveDrillCheckpoint(
  checkpointDir: string,
  data: Omit<DrillCheckpoint, 'checkpointDigest'>,
): { filePath: string; checkpoint: DrillCheckpoint } {
  const resolvedDir = path.resolve(checkpointDir);
  fs.mkdirSync(resolvedDir, { recursive: true });

  const checkpointDigest = computeCheckpointDigest(data);
  const checkpoint: DrillCheckpoint = {
    ...data,
    checkpointDigest,
  };

  const filePath = getCheckpointPath(resolvedDir, data.drillId);
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(checkpoint, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);

  return { filePath, checkpoint };
}

/**
 * Loads and verifies a persisted drill checkpoint. Returns `null` if absent;
 * throws `CheckpointIntegrityError` on malformed JSON, missing fields, or digest mismatch.
 */
export function loadDrillCheckpoint(
  checkpointDir: string,
  drillId: string,
): DrillCheckpoint | null {
  const filePath = getCheckpointPath(checkpointDir, drillId);
  if (!fs.existsSync(filePath)) {
    return null;
  }

  let parsed: DrillCheckpoint;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as DrillCheckpoint;
  } catch (err) {
    throw new CheckpointIntegrityError(
      `Checkpoint "${filePath}" is invalid JSON: ${(err as Error).message}`,
    );
  }

  if (
    parsed.checkpointVersion !== '1.0.0' ||
    !parsed.drillId ||
    !parsed.backupId ||
    !Array.isArray(parsed.completedPhases) ||
    !Array.isArray(parsed.steps) ||
    !parsed.checkpointDigest
  ) {
    throw new CheckpointIntegrityError(
      `Checkpoint "${filePath}" is missing required structural fields.`,
    );
  }

  const { checkpointDigest, ...unsigned } = parsed;
  const actualDigest = computeCheckpointDigest(unsigned);
  if (actualDigest !== checkpointDigest) {
    throw new CheckpointIntegrityError(
      `Checkpoint digest mismatch for "${drillId}": expected ${checkpointDigest}, computed ${actualDigest}.`,
    );
  }

  return parsed;
}

/** Lists all valid checkpoints in `checkpointDir`, ordered deterministically by `drillId`. */
export function listDrillCheckpoints(checkpointDir: string): DrillCheckpoint[] {
  const resolvedDir = path.resolve(checkpointDir);
  if (!fs.existsSync(resolvedDir)) {
    return [];
  }

  const files = fs
    .readdirSync(resolvedDir)
    .filter((f) => f.endsWith('.checkpoint.json'))
    .sort((a, b) => a.localeCompare(b));

  const checkpoints: DrillCheckpoint[] = [];
  for (const file of files) {
    const drillId = file.slice(0, -'.checkpoint.json'.length);
    const loaded = loadDrillCheckpoint(resolvedDir, drillId);
    if (loaded) {
      checkpoints.push(loaded);
    }
  }
  return checkpoints.sort((a, b) => a.drillId.localeCompare(b.drillId));
}

/** Removes a checkpoint file if present. Returns `true` when deleted. */
export function deleteDrillCheckpoint(checkpointDir: string, drillId: string): boolean {
  const filePath = getCheckpointPath(checkpointDir, drillId);
  if (!fs.existsSync(filePath)) {
    return false;
  }
  fs.rmSync(filePath, { force: true });
  return true;
}