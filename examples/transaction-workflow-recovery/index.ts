/**
 * Recovery demo with an in-memory fake network. Never signs or submits.
 * Run: npx ts-node examples/transaction-workflow-recovery/index.ts
 */
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import { AuditRecorder } from './audit-recorder';
import { FileCheckpointStore } from './checkpoint-store';
import { detectInterruption } from './interruption-detector';
import { reconcile } from './network-reconciler';
import { decideRecovery } from './recovery-decision-engine';
import { buildReport, reportToText } from './report-generator';
import { NetworkLookup, WorkflowCheckpoint } from './types';

export * from './types';
export * from './checkpoint-store';
export * from './interruption-detector';
export * from './network-reconciler';
export * from './recovery-decision-engine';
export * from './retry-manager';
export * from './recovery-executor';
export * from './audit-recorder';
export * from './report-generator';

async function main(): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wf-recovery-'));
  const store = new FileCheckpointStore(dir);
  const cp: WorkflowCheckpoint = {
    version: 1,
    workflowId: 'wf-demo',
    networkPassphrase: 'Test SDF Network ; September 2015',
    sourceAccount: 'GDEMO'.padEnd(56, 'A'),
    txFingerprint: 'fp-1',
    txHash: 'ab'.repeat(32),
    stages: [
      { stage: 'preparation', status: 'completed', at: '2026-01-01T00:00:00Z' },
      { stage: 'signing', status: 'completed', at: '2026-01-01T00:00:05Z' },
      { stage: 'submission', status: 'started', at: '2026-01-01T00:00:06Z' },
    ],
    submissionAttempts: [
      { attemptId: 'a1', txHash: 'ab'.repeat(32), at: '2026-01-01T00:00:06Z', outcome: 'unknown' },
    ],
    updatedAt: '2026-01-01T00:00:06Z',
  };
  await store.save(cp);
  const restored = (await store.load('wf-demo')) as WorkflowCheckpoint;

  const offline: NetworkLookup = {
    getTransaction: async () => {
      throw new Error('network unreachable');
    },
    getAccountSequence: async () => '0',
  };
  const interruption = detectInterruption(restored);
  const reconciliation = await reconcile(restored, offline);
  const decision = decideRecovery({ checkpoint: restored, interruption, reconciliation });
  const audit = new AuditRecorder();
  audit.record('recovery_decision', { decision: decision.decision });
  console.log(reportToText(buildReport(restored, interruption, reconciliation, decision)));
}

if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
