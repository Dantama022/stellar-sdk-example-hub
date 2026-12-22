import {
  AppealOutcomeImplementer,
  ImplementationError,
  buildImplementationReport,
  compensate,
  formatImplementationReport,
  planRecovery,
  runOutcomeDemo,
  validateConsistency,
} from '../examples/compliance/appeal-outcome';
import {
  FlakyStore,
  NOW,
  implementationConfig,
  makeScenario,
} from '../examples/compliance/appeal-outcome/fixtures';
import { lead, submitter } from '../examples/compliance/appeals/fixtures';

const run = (name: string) => {
  const s = makeScenario(name);
  const { execution } = s.implementer.implement(s.request);
  return { ...s, execution, id: s.decision.decisionId };
};

const statuses = (store: ReturnType<typeof run>['store'], id: string) =>
  Object.fromEntries(
    store.listRecords(id).map((r) => [r.recordId.replace(`${id}:`, ''), r.status]),
  );

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as ImplementationError).code;
  }
  return undefined;
};

describe('outcome validation', () => {
  it('requires authorization and matching references', () => {
    const s = makeScenario('overturned');
    const attempt = (change: object) => () => s.implementer.implement({ ...s.request, ...change });
    expect(code(attempt({ actor: lead }))).toBe('unauthorized');
    expect(code(attempt({ actor: { ...submitter, roles: ['decision_implementer'] } }))).toBe(
      'unauthorized',
    );
    expect(code(attempt({ appealId: 'nope' }))).toBe('not_found');
    expect(code(attempt({ decisionId: 'nope' }))).toBe('not_found');
    expect(code(attempt({ expectedRevisionId: 'stale' }))).toBe('revision_conflict');
    expect(s.store.listRevisions(s.decision.decisionId)).toHaveLength(1);
  });

  it.each([
    ['unresolved', (a: any) => delete a.finalOutcome],
    ['withdrawn', (a: any) => a.history.push({ to: 'withdrawn' })],
    ['contradictory impact', (a: any) => (a.impact.changesEffectiveDecision = false)],
    ['contradictory reconsideration', (a: any) => (a.reconsiderations[0].outcome = 'upheld')],
    ['incomplete', (a: any) => (a.reconsiderations[0].reason = '')],
  ])('rejects an %s appeal', (_name, mutate) => {
    const s = makeScenario('overturned');
    const appeal = s.workflow.getAppeal(s.request.appealId);
    mutate(appeal);
    const implementer = new AppealOutcomeImplementer(
      { getAppeal: () => appeal, getDecision: () => s.decision },
      s.store,
      implementationConfig,
    );
    expect(code(() => implementer.implement(s.request))).toBe('invalid_outcome');
  });

  it('enforces permitted transitions before writing', () => {
    const s = makeScenario('overturned');
    const implementer = new AppealOutcomeImplementer(s.workflow, s.store, {
      ...implementationConfig,
      permittedTransitions: { ...implementationConfig.permittedTransitions, rejected: [] },
    });
    expect(code(() => implementer.implement(s.request))).toBe('invalid_transition');
    expect(s.store.listExecutions(s.decision.decisionId)).toEqual([]);
  });
});

describe('transitions and synchronization', () => {
  it('leaves everything unchanged when upheld', () => {
    const { store, id, execution } = run('upheld');
    expect(execution).toMatchObject({ status: 'completed', revisedRevisionId: null, steps: [] });
    expect(store.listRevisions(id)).toHaveLength(1);
    expect(validateConsistency(store, execution).consistent).toBe(true);
  });

  it.each([
    ['overturned', 'pending_revalidation'],
    ['modified', 'approved'],
    ['returned', 'pending_revalidation'],
  ])('%s creates a new revision and keeps the original', (name, state) => {
    const { store, id, execution } = run(name);
    expect(store.listRevisions(id).map((r) => r.state)).toEqual(['rejected', state]);
    expect(validateConsistency(store, execution)).toMatchObject({ consistent: true, issues: [] });
  });

  it('updates only affected records', () => {
    const { store, id } = run('modified');
    const result = statuses(store, id);
    expect(result).toMatchObject({
      'req-destination': 'revalidation_required',
      finding: 'needs_review',
      'req-amount': 'current',
      remediation: 'open',
      'report-r0': 'superseded',
    });
    const records = store.listRecords(id);
    expect(records.filter((r) => r.type === 'revalidation_task')).toHaveLength(1);
    expect(records.find((r) => r.recordId.endsWith('req-amount'))!.decisionRevisionId).toBe(
      `${id}:r0`,
    );
  });
});

describe('idempotency and recovery', () => {
  it('does not duplicate revisions or tasks', () => {
    const s = run('overturned');
    const records = s.store.listRecords(s.id);
    const repeat = s.implementer.implement(s.request);
    expect(repeat.duplicate).toBe(true);
    expect(s.store.listRecords(s.id)).toEqual(records);
    expect(s.store.listRevisions(s.id)).toHaveLength(2);
  });

  const interrupted = () => {
    const store = new FlakyStore();
    const s = makeScenario('overturned', store);
    store.failAfter(3);
    const { execution } = s.implementer.implement(s.request);
    return { ...s, store, execution, id: s.decision.decisionId };
  };

  it('tracks a partial execution and resumes it', () => {
    const s = interrupted();
    expect(s.execution.status).toBe('partial');
    const plan = planRecovery(s.execution);
    expect(plan.appliedSteps).toHaveLength(3);
    expect(plan.remainingSteps.length).toBeGreaterThan(0);
    expect(validateConsistency(s.store, s.execution).consistent).toBe(false);

    const resumed = s.implementer.implement(s.request).execution;
    expect(resumed.status).toBe('completed');
    expect(resumed.events.length).toBeGreaterThan(s.execution.events.length);
    expect(s.store.listRevisions(s.id)).toHaveLength(2);
    expect(validateConsistency(s.store, resumed).consistent).toBe(true);
  });

  it('fails cleanly when nothing could be applied', () => {
    const store = new FlakyStore();
    const s = makeScenario('returned', store);
    const spy = jest.spyOn(store, 'appendRevision').mockImplementation(() => {
      throw new Error('secret detail');
    });
    const { execution } = s.implementer.implement(s.request);
    spy.mockRestore();
    expect(execution.status).toBe('failed');
    expect(JSON.stringify(execution)).not.toContain('secret detail');
  });

  it('compensates without deleting history, only when authorized', () => {
    const s = interrupted();
    const op = s.execution.operationId;
    const undo = (actor = lead) =>
      compensate(s.store, implementationConfig, op, actor, 'Downstream outage.', () => NOW);
    expect(code(() => undo(s.request.actor))).toBe('unauthorized');
    expect(undo().status).toBe('compensated');
    expect(s.store.listRevisions(s.id).map((r) => r.state)).toEqual([
      'rejected',
      'pending_revalidation',
      'rejected',
    ]);
    expect(statuses(s.store, s.id).finding).toBe('open');
    expect(code(undo)).toBe('invalid_transition');
    expect(code(() => s.implementer.implement(s.request))).toBe('revision_conflict');
  });

  it('does not overwrite a concurrent change when resuming', () => {
    const s = interrupted();
    const step = s.execution.steps.find((x) => x.status !== 'applied' && x.before)!;
    s.store.putRecord({ ...step.before!, status: 'resolved' });
    const resumed = s.implementer.implement(s.request).execution;
    expect(resumed.status).toBe('partial');
    expect(s.store.listRecords(s.id).find((r) => r.recordId === step.targetId)!.status).toBe(
      'resolved',
    );
  });

  it('blocks other operations until a failed one is recovered', () => {
    const s = makeScenario('returned');
    const spy = jest.spyOn(s.store, 'appendRevision').mockImplementationOnce(() => {
      throw new Error('down');
    });
    expect(s.implementer.implement(s.request).execution.status).toBe('failed');
    spy.mockRestore();
    const appeal = s.workflow.getAppeal(s.request.appealId);
    const other = new AppealOutcomeImplementer(
      { getAppeal: () => ({ ...appeal, appealId: 'apl-other' }), getDecision: () => s.decision },
      s.store,
      implementationConfig,
    );
    expect(code(() => other.implement(s.request))).toBe('revision_conflict');
  });

  it('can repeat a compensation that did not finish', () => {
    const s = interrupted();
    const undo = () =>
      compensate(s.store, implementationConfig, s.execution.operationId, lead, 'x', () => NOW);
    const save = jest.spyOn(s.store, 'saveExecution').mockImplementationOnce(() => {
      throw new Error('crash');
    });
    expect(undo).toThrow('crash');
    save.mockRestore();
    const result = undo();
    expect(result.steps.map((x) => x.status)).not.toContain('compensation_skipped');
    expect(s.store.listRevisions(s.id)).toHaveLength(3);
  });

  it('does not overwrite a record changed by someone else', () => {
    const s = interrupted();
    const step = s.execution.steps.find((x) => x.status === 'applied' && x.after)!;
    s.store.putRecord({ ...step.after!, status: 'resolved' });
    const result = compensate(s.store, implementationConfig, s.execution.operationId, lead, 'x');
    expect(result.steps.find((x) => x.stepId === step.stepId)!.status).toBe('compensation_skipped');
    expect(s.store.listRecords(s.id).find((r) => r.recordId === step.targetId)!.status).toBe(
      'resolved',
    );
  });
});

describe('consistency and reports', () => {
  it('detects stale references and missing revalidation tasks', () => {
    const { store, id, execution } = run('overturned');
    for (const record of store.listRecords(id)) {
      if (record.recordId.endsWith('req-amount')) {
        store.putRecord({ ...record, decisionRevisionId: `${id}:r0` });
      }
      if (record.type === 'revalidation_task') store.putRecord({ ...record, status: 'voided' });
    }
    expect(validateConsistency(store, execution).issues.map((i) => i.code)).toEqual([
      'stale_revision_reference',
      'missing_revalidation_task',
      'missing_revalidation_task',
    ]);
  });

  it('detects conflicting active decisions', () => {
    const { store, id, execution } = run('overturned');
    const [, revised] = store.listRevisions(id);
    store.appendRevision({ ...revised, revisionId: `${id}:rx` });
    expect(validateConsistency(store, execution).issues.map((i) => i.code)).toContain(
      'conflicting_active_decision',
    );
  });

  it('are deterministic and distinguish outcomes', () => {
    const reports = runOutcomeDemo();
    expect(reports).toEqual(runOutcomeDemo());
    expect(reports.interrupted.status).toBe('partial');
    expect(reports.recovered.status).toBe('completed');
    expect(reports.inconsistent.consistency.consistent).toBe(false);
    expect(formatImplementationReport(reports.upheld)).toContain('no new revision');
    const s = run('modified');
    expect(buildImplementationReport(s.store, s.execution.operationId, NOW).transitions).toEqual([
      'rejected -> approved',
    ]);
  });
});
