import { promises as fs } from 'fs';
import path from 'path';
import { STAGES, WorkflowCheckpoint } from './types';

export class CorruptCheckpointError extends Error {
  constructor(
    workflowId: string,
    public readonly problems: string[],
  ) {
    super(`Checkpoint for "${workflowId}" is corrupt: ${problems.join('; ')}`);
    this.name = 'CorruptCheckpointError';
  }
}

const SECRET_KEY = /(secret|seed|private|mnemonic|password|signature)/i;
const SECRET_SEED = /\bS[A-Z2-7]{55}\b/;
const SAFE_ID = /^[A-Za-z0-9_.-]{1,128}$/;

/** Returns a list of problems; empty means structurally valid and secret-free. */
export function validateCheckpoint(raw: unknown): string[] {
  const problems: string[] = [];
  if (!raw || typeof raw !== 'object') return ['not an object'];
  const c = raw as Record<string, unknown>;
  if (c.version !== 1) problems.push('unsupported version');
  for (const k of ['workflowId', 'networkPassphrase', 'sourceAccount', 'updatedAt']) {
    if (typeof c[k] !== 'string' || !c[k]) problems.push(`missing ${k}`);
  }
  if (typeof c.workflowId === 'string' && !SAFE_ID.test(c.workflowId))
    problems.push('invalid workflowId');
  if (!Array.isArray(c.stages)) problems.push('stages must be an array');
  else {
    c.stages.forEach((s, i) => {
      const r = s as Record<string, unknown>;
      if (!STAGES.includes(r?.stage as never)) problems.push(`stages[${i}].stage invalid`);
      if (!['started', 'completed', 'failed'].includes(r?.status as string))
        problems.push(`stages[${i}].status invalid`);
    });
  }
  if (!Array.isArray(c.submissionAttempts)) problems.push('submissionAttempts must be an array');
  problems.push(...findSecrets(c));
  return problems;
}

function findSecrets(value: unknown, pathName = ''): string[] {
  if (typeof value === 'string')
    return SECRET_SEED.test(value) ? [`${pathName || 'value'} looks like a secret seed`] : [];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => {
    const here = pathName ? `${pathName}.${k}` : k;
    return [
      ...(SECRET_KEY.test(k) ? [`${here} is a forbidden secret-bearing field`] : []),
      ...findSecrets(v, here),
    ];
  });
}

/**
 * One JSON file per workflow. Writes are atomic on POSIX filesystems
 * (write temp file, then rename), so a crash leaves either the old or the new
 * checkpoint, never a half-written one. Durability across power loss is NOT
 * guaranteed (no fsync of the directory); see README.
 */
export class FileCheckpointStore {
  constructor(private readonly dir: string) {}

  private file(workflowId: string): string {
    if (!SAFE_ID.test(workflowId)) throw new Error('Invalid workflowId');
    return path.join(this.dir, `${workflowId}.json`);
  }

  async save(checkpoint: WorkflowCheckpoint): Promise<void> {
    const problems = validateCheckpoint(checkpoint);
    if (problems.length) throw new CorruptCheckpointError(checkpoint.workflowId, problems);
    await fs.mkdir(this.dir, { recursive: true });
    const target = this.file(checkpoint.workflowId);
    const tmp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(checkpoint, null, 2), 'utf8');
    await fs.rename(tmp, target);
  }

  /** Returns undefined when absent; throws CorruptCheckpointError when unreadable/invalid. */
  async load(workflowId: string): Promise<WorkflowCheckpoint | undefined> {
    let text: string;
    try {
      text = await fs.readFile(this.file(workflowId), 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw e;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new CorruptCheckpointError(workflowId, ['not valid JSON (truncated or damaged file)']);
    }
    const problems = validateCheckpoint(parsed);
    if (problems.length) throw new CorruptCheckpointError(workflowId, problems);
    return parsed as WorkflowCheckpoint;
  }

  async list(): Promise<string[]> {
    try {
      return (await fs.readdir(this.dir))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
        .sort();
    } catch {
      return [];
    }
  }
}
