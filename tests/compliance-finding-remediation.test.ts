import {
  Actor,
  DEMO_ACTORS,
  FindingError,
  FindingsRegistry,
  addDependency,
  approveRemediation,
  assignOwner,
  classifyByRules,
  closeFinding,
  completeAction,
  escalateOverdue,
  markImplemented,
  overdueFindings,
  proposeRemediation,
  reopenFinding,
  resolveDependency,
  setTargetDate,
  startInvestigation,
  syntheticFinding,
  verifyAuditTrail,
  verifyRemediation,
} from '../examples/compliance-qa-findings';

const { qa, manager, owner, verifier } = DEMO_ACTORS;
const owner2: Actor = { actorId: 'own-eli', roles: ['remediation_owner'] };
const NOW = '2026-12-01T09:00:00.000Z';
const PASS = {
  expectedOutcome: 'hash matches',
  actualOutcome: 'hash matches',
  evidenceRefs: ['log-1'],
};

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(FindingError);
    return (e as FindingError).code;
  }
  return 'no error';
}

function setup(cfg = {}) {
  const reg = new FindingsRegistry(cfg, () => NOW);
  const id = reg.create(syntheticFinding(), qa).findingId;
  classifyByRules(reg, id, qa);
  return { reg, id };
}

function toImplemented(cfg = {}) {
  const { reg, id } = setup(cfg);
  assignOwner(reg, id, owner.actorId, manager);
  startInvestigation(reg, id, owner);
  proposeRemediation(reg, id, [{ actionId: 'act-1', description: 'Re-ingest and rehash' }], owner);
  approveRemediation(reg, id, manager);
  completeAction(reg, id, 'act-1', ['ticket-1'], owner);
  markImplemented(reg, id, owner);
  return { reg, id };
}

describe('lifecycle transitions', () => {
  it('runs the full lifecycle with one audit event per step', () => {
    const { reg, id } = toImplemented();
    verifyRemediation(reg, id, PASS, verifier);
    const f = closeFinding(reg, id, manager);
    expect(f.status).toBe('closed');
    expect(f.resolvedAt).toBe(NOW);
    expect(f.audit.filter((e) => e.toStatus).map((e) => e.toStatus)).toEqual([
      'detected',
      'classified',
      'assigned',
      'investigating',
      'remediation_proposed',
      'remediation_approved',
      'remediation_implemented',
      'verified',
      'closed',
    ]);
    expect(f.audit.find((e) => e.action === 'action_completed')).toBeDefined();
    expect(verifyAuditTrail(f).complete).toBe(true);
  });

  it('rejects invalid transitions', () => {
    const { reg, id } = setup();
    expect(code(() => reg.transition(reg.get(id), 'closed', manager, 'x'))).toBe(
      'invalid_transition',
    );
    expect(code(() => approveRemediation(reg, id, manager))).toBe('invalid_transition');
    assignOwner(reg, id, owner.actorId, manager);
    expect(code(() => markImplemented(reg, id, owner))).toBe('invalid_transition');
    startInvestigation(reg, id, owner);
    expect(code(() => completeAction(reg, id, 'act-1', [], owner))).toBe('invalid_transition');
    expect(code(() => verifyRemediation(reg, id, PASS, verifier))).toBe('invalid_transition');
  });

  it('rejects unauthorized transitions', () => {
    const { reg, id } = setup();
    expect(code(() => assignOwner(reg, id, owner.actorId, qa))).toBe('unauthorized_transition');
    assignOwner(reg, id, owner.actorId, manager);
    expect(code(() => startInvestigation(reg, id, owner2))).toBe('unauthorized_transition');
    expect(code(() => startInvestigation(reg, id, { ...manager, actorId: owner.actorId }))).toBe(
      'unauthorized_transition',
    );
    startInvestigation(reg, id, owner);
    proposeRemediation(reg, id, [{ actionId: 'a', description: 'd' }], owner);
    expect(
      code(() =>
        approveRemediation(reg, id, { actorId: owner.actorId, roles: ['compliance_manager'] }),
      ),
    ).toBe('unauthorized_transition');
    expect(code(() => approveRemediation(reg, id, verifier))).toBe('unauthorized_transition');
    expect(reg.get(id).status).toBe('remediation_proposed');
  });

  it('allows sending a proposal back to investigation', () => {
    const { reg, id } = setup();
    assignOwner(reg, id, owner.actorId, manager);
    startInvestigation(reg, id, owner);
    expect(code(() => proposeRemediation(reg, id, [], owner))).toBe('invalid_input');
    proposeRemediation(reg, id, [{ actionId: 'a', description: 'd' }], owner);
    reg.transition(reg.get(id), 'investigating', owner, 'needs more analysis');
    expect(reg.get(id).status).toBe('investigating');
  });
});

describe('owner assignment', () => {
  it('requires an owner before owner-only steps', () => {
    const { reg, id } = setup();
    expect(code(() => startInvestigation(reg, id, owner))).toBe('missing_owner');
    expect(code(() => assignOwner(reg, id, '', manager))).toBe('missing_owner');
  });

  it('reassigns while open, records the change, and rejects no-op or late reassignment', () => {
    const { reg, id } = setup();
    assignOwner(reg, id, owner.actorId, manager);
    startInvestigation(reg, id, owner);
    expect(code(() => assignOwner(reg, id, owner.actorId, manager))).toBe('invalid_input');
    assignOwner(reg, id, owner2.actorId, manager, 'original owner on leave');
    const f = reg.get(id);
    expect(f.ownerId).toBe('own-eli');
    expect(f.status).toBe('investigating');
    expect(f.audit.at(-1)).toMatchObject({
      action: 'reassigned',
      details: 'own-cy -> own-eli: original owner on leave',
    });
    expect(
      code(() => proposeRemediation(reg, id, [{ actionId: 'a', description: 'd' }], owner)),
    ).toBe('unauthorized_transition');
    const done = toImplemented();
    expect(code(() => assignOwner(done.reg, done.id, owner2.actorId, manager))).toBe(
      'invalid_transition',
    );
  });

  it('requires classification before assignment', () => {
    const reg = new FindingsRegistry({}, () => NOW);
    const id = reg.create(syntheticFinding(), qa).findingId;
    expect(code(() => assignOwner(reg, id, owner.actorId, manager))).toBe('invalid_transition');
    const f = reg.get(id);
    f.status = 'reopened';
    expect(code(() => assignOwner(reg, id, owner.actorId, manager))).toBe('invalid_transition');
  });
});

describe('dependencies, target dates and overdue escalation', () => {
  it('blocks implementation until dependencies are resolved', () => {
    const { reg, id } = setup();
    assignOwner(reg, id, owner.actorId, manager);
    addDependency(reg, id, 'dep-1', 'Vendor re-export', owner);
    expect(code(() => addDependency(reg, id, 'dep-1', 'dup', owner))).toBe('invalid_input');
    startInvestigation(reg, id, owner);
    proposeRemediation(reg, id, [{ actionId: 'act-1', description: 'd' }], owner);
    approveRemediation(reg, id, manager);
    expect(code(() => completeAction(reg, id, 'act-x', [], owner))).toBe('not_found');
    completeAction(reg, id, 'act-1', ['t'], owner);
    expect(code(() => markImplemented(reg, id, owner))).toBe('invalid_transition');
    expect(code(() => resolveDependency(reg, id, 'dep-x', owner))).toBe('not_found');
    resolveDependency(reg, id, 'dep-1', owner);
    expect(markImplemented(reg, id, owner).status).toBe('remediation_implemented');
  });

  it('identifies and escalates overdue findings once', () => {
    const { reg, id } = setup();
    expect(code(() => setTargetDate(reg, id, 'soon', manager))).toBe('invalid_input');
    expect(code(() => setTargetDate(reg, id, '2026-11-20T00:00:00.000Z', owner))).toBe(
      'unauthorized_transition',
    );
    setTargetDate(reg, id, '2026-11-20T00:00:00.000Z', manager);
    expect(overdueFindings(reg, NOW).map((f) => f.findingId)).toEqual([id]);
    expect(overdueFindings(reg, '2026-11-01T00:00:00.000Z')).toEqual([]);
    expect(escalateOverdue(reg, NOW, manager)).toEqual([id]);
    expect(escalateOverdue(reg, NOW, manager)).toEqual([]);
    expect(reg.get(id).escalated).toBe(true);
    expect(reg.get(id).audit.filter((e) => e.action === 'escalated_overdue')).toHaveLength(1);
  });

  it('does not report closed findings as overdue', () => {
    const { reg, id } = toImplemented();
    setTargetDate(reg, id, '2026-11-20T00:00:00.000Z', manager);
    verifyRemediation(reg, id, PASS, verifier);
    closeFinding(reg, id, manager);
    expect(overdueFindings(reg, NOW)).toEqual([]);
  });
});

describe('independent verification', () => {
  it('requires evidence and an independent verifier', () => {
    const { reg, id } = toImplemented();
    expect(code(() => verifyRemediation(reg, id, { ...PASS, evidenceRefs: [] }, verifier))).toBe(
      'verification_required',
    );
    expect(
      code(() => verifyRemediation(reg, id, PASS, { actorId: owner.actorId, roles: ['verifier'] })),
    ).toBe('unauthorized_transition');
    expect(code(() => verifyRemediation(reg, id, PASS, manager))).toBe('unauthorized_transition');
    expect(reg.get(id).verifications).toEqual([]);
  });

  it('does not close a finding just because an action was marked complete', () => {
    const { reg, id } = toImplemented();
    expect(code(() => closeFinding(reg, id, manager))).toBe('verification_required');
    expect(reg.get(id).status).toBe('remediation_implemented');
  });

  it('reopens on failed verification and preserves earlier results', () => {
    const { reg, id } = toImplemented();
    const fail = verifyRemediation(
      reg,
      id,
      { ...PASS, actualOutcome: 'hash still differs' },
      verifier,
    );
    expect(fail).toMatchObject({
      passed: false,
      cycle: 0,
      failures: ['expected "hash matches" but observed "hash still differs"'],
    });
    expect(reg.get(id).status).toBe('reopened');

    startInvestigation(reg, id, owner);
    proposeRemediation(
      reg,
      id,
      [{ actionId: 'act-2', description: 'Restore from cold storage' }],
      owner,
    );
    approveRemediation(reg, id, manager);
    completeAction(reg, id, 'act-2', [], owner);
    markImplemented(reg, id, owner);
    const missingEvidence = verifyRemediation(reg, id, PASS, verifier);
    expect(missingEvidence.failures).toEqual(['action act-2 has no evidence']);

    startInvestigation(reg, id, owner);
    proposeRemediation(reg, id, [{ actionId: 'act-3', description: 'Attach evidence' }], owner);
    approveRemediation(reg, id, manager);
    expect(code(() => markImplemented(reg, id, owner))).toBe('no error');
    expect(reg.get(id).status).toBe('remediation_implemented');
    const incomplete = verifyRemediation(reg, id, PASS, verifier);
    expect(incomplete.failures).toEqual([
      'action act-2 has no evidence',
      'action act-3 not completed',
    ]);

    const f = reg.get(id);
    expect(f.verifications.map((v) => [v.sequence, v.passed, v.cycle])).toEqual([
      [0, false, 0],
      [1, false, 1],
      [2, false, 2],
    ]);
    expect(verifyAuditTrail(f).complete).toBe(true);
  });

  it('enforces the configured number of verifications in the current cycle', () => {
    const { reg, id } = toImplemented({ requiredVerifications: 2 });
    verifyRemediation(reg, id, PASS, verifier);
    expect(reg.get(id).status).toBe('verified');
    expect(code(() => closeFinding(reg, id, manager))).toBe('verification_required');
    verifyRemediation(reg, id, PASS, { actorId: 'ver-eve', roles: ['verifier'] });
    expect(reg.get(id).audit.at(-1)?.action).toBe('additional_verification');
    expect(closeFinding(reg, id, manager).status).toBe('closed');
  });

  it('fails verification from verified back to reopened', () => {
    const { reg, id } = toImplemented({ requiredVerifications: 2 });
    verifyRemediation(reg, id, PASS, verifier);
    verifyRemediation(
      reg,
      id,
      { ...PASS, actualOutcome: 'regressed' },
      { actorId: 'ver-eve', roles: ['verifier'] },
    );
    expect(reg.get(id).status).toBe('reopened');
    expect(reg.get(id).verifications.map((v) => v.passed)).toEqual([true, false]);
  });
});

describe('closure and reopening', () => {
  it('rejects duplicate closure and reopens closed findings with a reason', () => {
    const { reg, id } = toImplemented();
    verifyRemediation(reg, id, PASS, verifier);
    closeFinding(reg, id, manager);
    expect(code(() => closeFinding(reg, id, manager))).toBe('duplicate_closure');
    expect(code(() => reg.transition(reg.get(id), 'closed', manager, 'again'))).toBe(
      'duplicate_closure',
    );
    expect(code(() => reopenFinding(reg, id, ' ', manager))).toBe('invalid_input');
    expect(code(() => reopenFinding(reg, id, 'new evidence', owner))).toBe(
      'unauthorized_transition',
    );
    const f = reopenFinding(reg, id, 'Same hash mismatch seen in next QA run', manager);
    expect(f.status).toBe('reopened');
    expect(f.resolvedAt).toBeUndefined();

    assignOwner(reg, id, owner2.actorId, manager, 'fresh eyes');
    startInvestigation(reg, id, owner2);
    proposeRemediation(reg, id, [{ actionId: 'act-9', description: 'Fix ingestion job' }], owner2);
    approveRemediation(reg, id, manager);
    completeAction(reg, id, 'act-9', ['pr-9'], owner2);
    markImplemented(reg, id, owner2);
    expect(code(() => closeFinding(reg, id, manager))).toBe('verification_required');
    verifyRemediation(reg, id, PASS, verifier);
    expect(closeFinding(reg, id, manager).status).toBe('closed');
    const final = reg.get(id);
    expect(final.verifications.map((v) => v.cycle)).toEqual([0, 1]);
    expect(final.audit.filter((e) => e.toStatus === 'closed')).toHaveLength(2);
    expect(verifyAuditTrail(final).complete).toBe(true);
  });
});
