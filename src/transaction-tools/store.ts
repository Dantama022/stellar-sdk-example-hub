import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export type Status =
  | 'CREATED'
  | 'SUBMITTING'
  | 'PENDING_RECONCILIATION'
  | 'CONFIRMED'
  | 'FAILED'
  | 'EXPIRED'
  | 'UNKNOWN';

export interface Job {
  hash: string;
  network: string;
  endpoint: string;
  envelopeRef: string;
  envelopeDigest: string;
  version: number;
  status: Status;
  attempts: number;
  firstSubmission: number | null;
  lastAttempt: number | null;
  lastError: string | null;
  lastReconciliation: number | null;
}

export interface Store {
  read(key: string): Job | undefined;
  // Publish only if the preceding version is still current. Version zero creates a job.
  publish(key: string, next: Job): boolean;
}

export const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export class FileStore implements Store {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }

  read(key: string) {
    let latest: Job | undefined;
    for (let i = 0; ; i++) {
      try {
        latest = JSON.parse(readFileSync(join(this.directory, digest(key) + '.' + i), 'utf8'));
        if (!latest || latest.version !== i) throw Error('Corrupt submission history');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return latest;
        throw error;
      }
    }
  }

  publish(key: string, next: Job) {
    if ((this.read(key)?.version ?? -1) + 1 !== next.version) return false;
    const tmp = join(this.directory, randomUUID());
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx', flush: true });
    try {
      // Hard-link a complete record without overwriting another worker's revision.
      linkSync(tmp, join(this.directory, digest(key) + '.' + next.version));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    } finally {
      unlinkSync(tmp);
    }
  }
}
