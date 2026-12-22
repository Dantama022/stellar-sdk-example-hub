import { createHash } from 'crypto';

export interface WorkflowAction {
  id: string;
  status: 'pending' | 'completed';
  transactionHash?: string;
}

export interface WorkflowCheckpoint {
  version: 1;
  workflowId: string;
  createdAt: string;
  actions: WorkflowAction[];
  integrityHash: string;
}

export type LedgerOutcome = 'confirmed' | 'failed' | 'uncertain' | 'not_found';
export type CheckpointStore = {
  save(checkpoint: WorkflowCheckpoint): Promise<void>;
  load(workflowId: string): Promise<WorkflowCheckpoint | undefined>;
};

function payload(checkpoint: WorkflowCheckpoint): string {
  return JSON.stringify({
    version: checkpoint.version,
    workflowId: checkpoint.workflowId,
    createdAt: checkpoint.createdAt,
    actions: checkpoint.actions,
  });
}

export function createCheckpoint(
  data: Omit<WorkflowCheckpoint, 'version' | 'integrityHash'>,
): WorkflowCheckpoint {
  const checkpoint: WorkflowCheckpoint = { ...data, version: 1, integrityHash: '' };
  checkpoint.integrityHash = createHash('sha256').update(payload(checkpoint)).digest('hex');
  return checkpoint;
}

export function validateCheckpoint(checkpoint: WorkflowCheckpoint): void {
  if (checkpoint.version !== 1) throw new Error('Unsupported checkpoint version');
  if (!checkpoint.workflowId || !Array.isArray(checkpoint.actions)) {
    throw new Error('Malformed checkpoint');
  }
  if (
    Object.keys(checkpoint).some(
      (key) => !['version', 'workflowId', 'createdAt', 'actions', 'integrityHash'].includes(key),
    )
  ) {
    throw new Error('Checkpoint contains unsupported fields');
  }
  for (const action of checkpoint.actions) {
    if (
      Object.keys(action).some((key) => !['id', 'status', 'transactionHash'].includes(key))
    ) {
      throw new Error('Checkpoint action contains unsupported fields');
    }
    if (!action.id || !['pending', 'completed'].includes(action.status)) {
      throw new Error('Malformed checkpoint action');
    }
  }
  if (new Set(checkpoint.actions.map((action) => action.id)).size !== checkpoint.actions.length) {
    throw new Error('Duplicate action identifier');
  }
  const expected = createHash('sha256').update(payload(checkpoint)).digest('hex');
  if (expected !== checkpoint.integrityHash) throw new Error('Checkpoint integrity mismatch');
}

/** Demonstration-only store. Use transactional durable storage for real recovery. */
export class MemoryCheckpointStore implements CheckpointStore {
  private readonly records = new Map<string, WorkflowCheckpoint>();

  async save(checkpoint: WorkflowCheckpoint): Promise<void> {
    validateCheckpoint(checkpoint);
    this.records.set(checkpoint.workflowId, structuredClone(checkpoint));
  }

  async load(workflowId: string): Promise<WorkflowCheckpoint | undefined> {
    const value = this.records.get(workflowId);
    if (!value) return undefined;
    validateCheckpoint(value);
    return structuredClone(value);
  }
}

export async function restoreCheckpoint(
  checkpoint: WorkflowCheckpoint,
  reconcile: (hash: string) => Promise<LedgerOutcome>,
  dryRun = true,
): Promise<{ completed: string[]; pending: string[]; review: string[]; dryRun: boolean }> {
  validateCheckpoint(checkpoint);
  const completed: string[] = [];
  const pending: string[] = [];
  const review: string[] = [];
  for (const action of checkpoint.actions) {
    if (!action.transactionHash) {
      if (action.status === 'completed') completed.push(action.id);
      else pending.push(action.id);
      continue;
    }
    const outcome = await reconcile(action.transactionHash);
    if (outcome === 'confirmed') completed.push(action.id);
    else if (outcome === 'uncertain' || outcome === 'not_found' || outcome === 'failed') {
      review.push(action.id);
    }
  }
  return { completed, pending, review, dryRun };
}

export async function demonstrateCheckpointing(): Promise<void> {
  const checkpoint = createCheckpoint({
    workflowId: 'mock-workflow',
    createdAt: new Date(0).toISOString(),
    actions: [{ id: 'read-account', status: 'completed' }],
  });
  const store = new MemoryCheckpointStore();
  await store.save(checkpoint);
  console.log(await restoreCheckpoint(checkpoint, async () => 'uncertain'));
}

if (require.main === module) {
  void demonstrateCheckpointing().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
