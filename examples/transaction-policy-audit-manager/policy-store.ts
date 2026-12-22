import * as fs from 'fs';
import * as path from 'path';
import { AuditStoreState } from './types';

export interface PolicyStoreAdapter {
  load(): AuditStoreState;
  save(state: AuditStoreState): void;
}

export function createEmptyStoreState(): AuditStoreState {
  return {
    activeVersionId: null,
    versions: {},
    evaluations: [],
    rollbacks: [],
  };
}

export class InMemoryPolicyStore implements PolicyStoreAdapter {
  private state: AuditStoreState = createEmptyStoreState();

  load(): AuditStoreState {
    return JSON.parse(JSON.stringify(this.state)) as AuditStoreState;
  }

  save(state: AuditStoreState): void {
    this.state = JSON.parse(JSON.stringify(state)) as AuditStoreState;
  }
}

/**
 * Local JSON file storage adapter using atomic write-then-rename.
 * Note: Anyone with filesystem write access can alter the local audit file.
 */
export class JsonFilePolicyStore implements PolicyStoreAdapter {
  constructor(private readonly filePath: string) {}

  load(): AuditStoreState {
    if (!fs.existsSync(this.filePath)) {
      return createEmptyStoreState();
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AuditStoreState>;
    return {
      activeVersionId: parsed.activeVersionId ?? null,
      versions: parsed.versions ?? {},
      evaluations: Array.isArray(parsed.evaluations) ? parsed.evaluations : [],
      rollbacks: Array.isArray(parsed.rollbacks) ? parsed.rollbacks : [],
    };
  }

  save(state: AuditStoreState): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempPath, this.filePath);
  }
}
