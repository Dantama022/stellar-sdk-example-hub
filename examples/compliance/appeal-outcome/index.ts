/**
 * Appeal outcome implementation and decision state synchronization (ISSUE-539).
 *
 * Run: npx ts-node examples/compliance/appeal-outcome/index.ts [--json]
 */
import { FlakyStore, makeScenario, NOW } from './fixtures';
import { buildImplementationReport, formatImplementationReport } from './implementation-report';
import { ImplementationReport } from './implementation-report';

export * from './types';
export * from './errors';
export * from './compliance-store';
export * from './outcome-validator';
export * from './decision-state-manager';
export * from './dependency-synchronizer';
export * from './outcome-idempotency';
export * from './consistency-validator';
export * from './appeal-outcome-implementation';
export * from './implementation-recovery';
export * from './implementation-report';

export function runOutcomeDemo(): Record<string, ImplementationReport> {
  const reports: Record<string, ImplementationReport> = {};

  for (const name of ['upheld', 'overturned', 'modified']) {
    const s = makeScenario(name);
    const { execution } = s.implementer.implement(s.request);
    reports[name] = buildImplementationReport(s.store, execution.operationId, NOW);
  }

  const duplicate = makeScenario('overturned');
  duplicate.implementer.implement(duplicate.request);
  const repeat = duplicate.implementer.implement(duplicate.request);
  reports[`duplicate (detected: ${repeat.duplicate})`] = buildImplementationReport(
    duplicate.store,
    repeat.execution.operationId,
    NOW,
  );

  const store = new FlakyStore();
  const interrupted = makeScenario('overturned', store);
  store.failAfter(3);
  const partial = interrupted.implementer.implement(interrupted.request).execution;
  reports.interrupted = buildImplementationReport(store, partial.operationId, NOW);
  interrupted.implementer.implement(interrupted.request);
  reports.recovered = buildImplementationReport(store, partial.operationId, NOW);

  const drift = makeScenario('overturned');
  const applied = drift.implementer.implement(drift.request).execution;
  const record = drift.store
    .listRecords(drift.decision.decisionId)
    .find((r) => r.recordId.endsWith('req-amount'))!;
  drift.store.putRecord({ ...record, decisionRevisionId: `${drift.decision.decisionId}:r0` });
  reports.inconsistent = buildImplementationReport(drift.store, applied.operationId, NOW);

  return reports;
}

if (require.main === module) {
  const reports = runOutcomeDemo();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(reports, null, 2));
  } else {
    for (const [name, report] of Object.entries(reports)) {
      console.log(`\n=== ${name} ===\n${formatImplementationReport(report)}`);
    }
  }
}
