/**
 * Demo: append workflow events, verify, tamper, detect, checkpoint.
 * Run: npx ts-node examples/transaction-audit-integrity/index.ts
 */
import { AppendOnlyAuditLog } from './audit-storage';
import { createCheckpoint, exportCheckpoint, verifyAgainstCheckpoint } from './checkpoint-manager';
import { inspectWorkflow } from './audit-inspector';
import { detectTampering } from './tamper-detector';
import { verifyChain } from './integrity-verifier';
import { AuditEvent, WorkflowStage } from './types';

export * from './types';
export * from './audit-storage';
export * from './hash-chain';
export * from './integrity-verifier';
export * from './tamper-detector';
export * from './checkpoint-manager';
export * from './audit-inspector';
export * from './metadata-redactor';
export * from './event-serializer';

function main(): void {
  const log = new AppendOnlyAuditLog();
  const stages: WorkflowStage[] = [
    'preparation',
    'validation',
    'simulation',
    'approval',
    'signing',
    'submission',
    'confirmation',
  ];
  stages.forEach((stage, i) =>
    log.append({
      eventId: `evt-${i}`,
      workflowId: 'wf-1',
      eventType: `${stage}.completed`,
      stage,
      outcome: 'succeeded',
      timestamp: `2026-01-01T00:00:0${i}.000Z`,
      metadata: {
        attempt: 1,
        secretKey: 'SABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW',
      },
    }),
  );

  const events = log.getAll();
  const checkpoint = exportCheckpoint(createCheckpoint(events));
  console.log('Checkpoint (store this OUTSIDE the system holding the log):\n' + checkpoint);
  console.log('\nUntouched chain:', verifyChain(events).valid ? 'valid' : 'INVALID');

  const tampered: AuditEvent[] = JSON.parse(JSON.stringify(events));
  tampered[2].outcome = 'failed';
  console.log('\nAfter editing event 2:');
  detectTampering(tampered).summary.forEach((l) => console.log('  ' + l));

  const rewritten = tampered.slice(0, 3);
  console.log(
    '\nTruncated log vs checkpoint consistent?',
    verifyAgainstCheckpoint(rewritten, checkpoint).consistent,
  );

  const t = inspectWorkflow(events, 'wf-1');
  console.log(`\nwf-1: chainValid=${t.chainValid} businessComplete=${t.businessComplete}`);
}

if (require.main === module) main();
