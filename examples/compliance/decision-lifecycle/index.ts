/**
 * Compliance decision lifecycle audit and historical reconstruction (ISSUE-540).
 *
 * Run: npx ts-node examples/compliance/decision-lifecycle/index.ts [--json]
 */
import { COMPLETE_PATH, makeEvents, record, storeWith } from './fixtures';
import { buildLifecycleAuditReport, formatLifecycleAuditReport } from './lifecycle-audit-report';
import { LifecycleAuditReport } from './lifecycle-audit-report';
import { LifecycleEventStore, readerFromEvents } from './lifecycle-event-store';

export * from './types';
export * from './lifecycle-transition-validator';
export * from './event-integrity';
export * from './state-reconstructor';
export * from './lifecycle-event-store';
export * from './historical-decision-query';
export * from './lifecycle-audit-report';

export function runLifecycleDemo(): Record<string, LifecycleAuditReport> {
  const generatedAt = '2026-12-20T00:00:00.000Z';
  const complete = storeWith('complete');
  const events = complete.events('complete');
  const head = complete.record('complete')!;
  const anchor = { sequence: head.sequence, digest: head.headDigest };

  const invalid = storeWith('invalid', COMPLETE_PATH.slice(0, 2));
  invalid.append({
    ...makeEvents('invalid')[3],
    previousState: 'verification_complete',
  });

  const sameTime = new LifecycleEventStore();
  record(
    sameTime,
    makeEvents('same-time', COMPLETE_PATH.slice(0, 3)).map((e) => ({
      ...e,
      timestamp: generatedAt,
    })),
  );

  return {
    complete: buildLifecycleAuditReport(complete, 'complete', { generatedAt, anchor }),
    before_appeal: buildLifecycleAuditReport(complete, 'complete', {
      generatedAt,
      at: { sequence: 4 },
    }),
    after_appeal: buildLifecycleAuditReport(complete, 'complete', {
      generatedAt,
      at: { timestamp: '2026-12-08T00:00:00.000Z' },
    }),
    invalid_transition: buildLifecycleAuditReport(invalid, 'invalid', {
      generatedAt,
      rejections: invalid.rejections('invalid'),
    }),
    missing_event: buildLifecycleAuditReport(
      readerFromEvents(events.filter((e) => e.sequence !== 4)),
      'complete',
      { generatedAt },
    ),
    modified_event: buildLifecycleAuditReport(
      readerFromEvents(events.map((e) => (e.sequence === 4 ? { ...e, actorId: 'someone' } : e))),
      'complete',
      { generatedAt, anchor },
    ),
    identical_timestamps: buildLifecycleAuditReport(sameTime, 'same-time', { generatedAt }),
    interrupted: buildLifecycleAuditReport(
      storeWith('interrupted', COMPLETE_PATH.slice(0, 6)),
      'interrupted',
      { generatedAt },
    ),
  };
}

if (require.main === module) {
  const reports = runLifecycleDemo();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    for (const [name, report] of Object.entries(reports)) {
      console.log(`\n=== ${name} ===\n${formatLifecycleAuditReport(report)}`);
    }
  }
}
