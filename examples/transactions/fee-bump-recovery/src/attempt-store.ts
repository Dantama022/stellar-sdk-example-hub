import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { AttemptStore } from './recovery';

/** Directory must already exist on a durable local filesystem with exclusive-create semantics. */
export class FileAttemptStore implements AttemptStore {
  constructor(private readonly directory: string) {}
  async claim(key: string, record: { originalHash: string; replacementHash: string; envelope: string }): Promise<boolean> {
    if (key !== `testnet:${record.originalHash}` || !/^[a-f0-9]{64}$/.test(record.originalHash)) throw new Error('Invalid attempt key');
    let file;
    try { file = await open(join(this.directory, `${record.originalHash}.json`), 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
    try {
      await file.writeFile(JSON.stringify({ key, ...record, recordedAt: new Date().toISOString() }));
      await file.sync();
    } finally { await file.close(); }
    return true;
  }
}
