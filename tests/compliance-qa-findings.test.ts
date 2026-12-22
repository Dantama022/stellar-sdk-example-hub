import {
  DEFAULT_CLASSIFICATION_RULES,
  DEMO_ACTORS,
  FindingError,
  FindingsRegistry,
  analyzeRecurrence,
  classifyByRules,
  classifyManually,
  computePriority,
  generateFindingsReport,
  matchRule,
  runDemo,
  syntheticFinding,
  verifyAuditTrail,
} from '../examples/compliance-qa-findings';

const { qa, manager, owner } = DEMO_ACTORS;
const NOW = '2026-12-01T09:00:00.000Z';

function registry(cfg = {}): FindingsRegistry {
  return new FindingsRegistry(cfg, () => NOW);
}

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(FindingError);
    return (e as FindingError).code;
  }
  return 'no error';
}

describe('finding creation', () => {
  it('creates a linked finding with a detection audit event', () => {
    const reg = registry();
    const f = reg.create(syntheticFinding(), qa);
    expect(f).toMatchObject({
      status: 'detected',
      detectedAt: NOW,
      qaReviewId: 'qa-rv-007',
      samplingRunId: 'qa-2026-11-risk',
      networkId: 'testnet',
      transactionHash: '7'.repeat(64),
    });
    expect(f.audit).toEqual([
      {
        sequence: 0,
        at: NOW,
        actorId: 'qa-ana',
        action: 'detected',
        fromStatus: undefined,
        toStatus: 'detected',
        details: 'Finding detected in QA review qa-rv-007',
      },
    ]);
  });

  it('detects duplicates by id and by observation', () => {
    const reg = registry();
    reg.create(syntheticFinding(), qa);
    expect(code(() => reg.create(syntheticFinding(), qa))).toBe('duplicate_finding');
    expect(code(() => reg.create(syntheticFinding({ findingId: 'fnd-2' }), qa))).toBe(
      'duplicate_finding',
    );
    expect(
      reg.create(syntheticFinding({ findingId: 'fnd-3', signals: ['audit_gap'] }), qa).findingId,
    ).toBe('fnd-3');
  });

  it('rejects missing evidence references and invalid input', () => {
    const reg = registry();
    expect(code(() => reg.create(syntheticFinding({ evidenceId: '' }), qa))).toBe(
      'missing_evidence_reference',
    );
    expect(code(() => reg.create(syntheticFinding({ qaReviewId: ' ' }), qa))).toBe(
      'missing_evidence_reference',
    );
    expect(code(() => reg.create(syntheticFinding({ findingId: '' }), qa))).toBe('invalid_input');
    expect(code(() => reg.create(syntheticFinding({ affectedRecords: 0 }), qa))).toBe(
      'invalid_input',
    );
    expect(code(() => reg.create(syntheticFinding(), owner))).toBe('unauthorized_transition');
    expect(code(() => reg.get('nope'))).toBe('not_found');
  });
});

describe('classification', () => {
  it('applies the first matching rule deterministically', () => {
    const f = { ...syntheticFinding(), signals: ['metadata_incomplete', 'hash_mismatch'] } as never;
    expect(matchRule(f, DEFAULT_CLASSIFICATION_RULES)?.ruleId).toBe('R-integrity');
    expect(
      matchRule({ ...syntheticFinding(), signals: [] } as never, DEFAULT_CLASSIFICATION_RULES),
    ).toBeUndefined();
    const reg = registry();
    reg.create(syntheticFinding(), qa);
    const c = classifyByRules(reg, 'fnd-1', qa);
    expect(c).toMatchObject({
      status: 'classified',
      category: 'broken_integrity_verification',
      severity: 'high',
    });
    expect(c.classificationHistory[0]).toMatchObject({
      method: 'rule',
      ruleId: 'R-integrity',
      pattern: 'isolated',
      actorId: 'qa-ana',
    });
  });

  it('requires manual classification when no rule matches', () => {
    const reg = registry();
    reg.create(syntheticFinding({ signals: ['unknown_signal'] }), qa);
    expect(code(() => classifyByRules(reg, 'fnd-1', qa))).toBe('invalid_classification');
    classifyManually(
      reg,
      'fnd-1',
      { category: 'incomplete_metadata', severity: 'low', rationale: 'Two required fields empty' },
      qa,
    );
    expect(reg.get('fnd-1').classificationHistory[0].method).toBe('manual');
  });

  it('rejects invalid classification input and unauthorized classifiers', () => {
    const reg = registry();
    reg.create(syntheticFinding(), qa);
    expect(
      code(() =>
        classifyManually(
          reg,
          'fnd-1',
          { category: 'bogus' as never, severity: 'low', rationale: 'x' },
          qa,
        ),
      ),
    ).toBe('invalid_classification');
    expect(
      code(() =>
        classifyManually(
          reg,
          'fnd-1',
          { category: 'missing_evidence', severity: 'huge' as never, rationale: 'x' },
          qa,
        ),
      ),
    ).toBe('invalid_classification');
    expect(
      code(() =>
        classifyManually(
          reg,
          'fnd-1',
          { category: 'missing_evidence', severity: 'low', rationale: ' ' },
          qa,
        ),
      ),
    ).toBe('invalid_classification');
    expect(code(() => classifyByRules(reg, 'fnd-1', owner))).toBe('unauthorized_transition');
  });

  it('preserves classification history on reclassification without resetting progress', () => {
    const reg = registry();
    reg.create(syntheticFinding(), qa);
    classifyByRules(reg, 'fnd-1', qa);
    reg.transition(reg.get('fnd-1'), 'assigned', manager, 'x');
    reg.get('fnd-1').ownerId = owner.actorId;
    classifyManually(
      reg,
      'fnd-1',
      {
        category: 'missing_evidence',
        severity: 'critical',
        rationale: 'Original file missing, not corrupted',
      },
      manager,
    );
    const f = reg.get('fnd-1');
    expect(f.status).toBe('assigned');
    expect(f.classificationHistory.map((c) => [c.category, c.severity, c.method])).toEqual([
      ['broken_integrity_verification', 'high', 'rule'],
      ['missing_evidence', 'critical', 'manual'],
    ]);
    expect(f.audit.at(-1)).toMatchObject({
      action: 'reclassified',
      details: expect.stringMatching(
        /^broken_integrity_verification\/high -> manual missing_evidence\/critical/,
      ),
    });
    expect(verifyAuditTrail(f).complete).toBe(true);
  });

  it('cannot classify closed-out workflow stages', () => {
    const reg = registry();
    reg.create(syntheticFinding(), qa);
    reg.get('fnd-1').status = 'remediation_approved';
    expect(code(() => classifyByRules(reg, 'fnd-1', qa))).toBe('invalid_transition');
  });

  it('distinguishes isolated findings from recurring patterns', () => {
    const reg = registry({ recurrenceThreshold: 2 });
    reg.create(syntheticFinding(), qa);
    reg.create(
      syntheticFinding({ findingId: 'fnd-2', evidenceId: 'ev-2', qaReviewId: 'qa-rv-8' }),
      qa,
    );
    expect(classifyByRules(reg, 'fnd-1', qa).classificationHistory[0].pattern).toBe('isolated');
    expect(classifyByRules(reg, 'fnd-2', qa).classificationHistory[0].pattern).toBe('recurring');
  });
});

describe('prioritization', () => {
  it('explains every factor and the resulting level', () => {
    const reg = registry();
    const f = classifyByRules(
      reg,
      reg.create(syntheticFinding({ affectedRecords: 60 }), qa).findingId,
      qa,
    );
    f.targetDate = '2026-11-30T00:00:00.000Z';
    const p = computePriority(f, reg.list(), NOW, reg.config);
    expect(p.factors).toEqual([
      { factor: 'severity', value: 'high', points: 3 },
      { factor: 'evidence_sensitivity', value: 'high', points: 2 },
      { factor: 'compliance_impact', value: 'regulatory', points: 3 },
      { factor: 'affected_records', value: '60', points: 2 },
      { factor: 'repeated_occurrence', value: '1 with same category/policy', points: 0 },
      { factor: 'remediation_deadline', value: 'overdue', points: 2 },
    ]);
    expect(p).toMatchObject({ level: 'P1', points: 12 });
    expect(p.explanation).toMatch(/^P1 from 12 points: severity=high \(\+3\)/);
  });

  it('scores lower-risk findings lower and floors critical severity at P2', () => {
    const reg = registry();
    const low = reg.create(
      syntheticFinding({
        evidenceSensitivity: 'low',
        complianceImpact: 'minimal',
        affectedRecords: 1,
        signals: ['metadata_incomplete'],
      }),
      qa,
    );
    classifyByRules(reg, low.findingId, qa);
    expect(computePriority(low, reg.list(), NOW, reg.config)).toMatchObject({
      level: 'P4',
      points: 1,
    });
    low.severity = 'critical';
    const p = computePriority(low, reg.list(), NOW, reg.config);
    expect(p.level).toBe('P2');
    expect(p.explanation).toMatch(/raised to P2 because severity is critical/);
    low.severity = undefined;
    low.targetDate = '2026-12-05T00:00:00.000Z';
    low.affectedRecords = 15;
    low.evidenceSensitivity = 'medium';
    low.complianceImpact = 'internal';
    expect(computePriority(low, reg.list(), NOW, reg.config)).toMatchObject({
      level: 'P3',
      points: 4,
    });
    low.targetDate = '2027-01-30T00:00:00.000Z';
    expect(computePriority(low, reg.list(), NOW, reg.config).factors.at(-1)).toMatchObject({
      points: 0,
    });
  });

  it('raises priority for repeated occurrences', () => {
    const reg = registry();
    for (let i = 1; i <= 3; i++)
      classifyByRules(
        reg,
        reg.create(syntheticFinding({ findingId: `f${i}`, evidenceId: `ev-${i}` }), qa).findingId,
        qa,
      );
    expect(computePriority(reg.get('f1'), reg.list(), NOW, reg.config).factors[4]).toEqual({
      factor: 'repeated_occurrence',
      value: '3 with same category/policy',
      points: 2,
    });
    expect(
      computePriority(reg.get('f1'), reg.list().slice(0, 2), NOW, reg.config).factors[4].points,
    ).toBe(1);
  });
});

describe('recurring finding analysis', () => {
  it('groups by category and policy version and flags possible systemic weakness', () => {
    const reg = registry();
    for (let i = 1; i <= 3; i++)
      classifyByRules(
        reg,
        reg.create(syntheticFinding({ findingId: `f${i}`, evidenceId: `ev-${i}` }), qa).findingId,
        qa,
      );
    classifyByRules(
      reg,
      reg.create(
        syntheticFinding({
          findingId: 'f4',
          evidenceId: 'ev-4',
          policyVersion: '4',
          workflowId: undefined,
        }),
        qa,
      ).findingId,
      qa,
    );
    reg.create(syntheticFinding({ findingId: 'f5', evidenceId: 'ev-5', signals: ['nothing'] }), qa);
    const groups = analyzeRecurrence(reg.list(), 3);
    expect(
      groups.map((g) => [g.key, g.count, g.frequency, g.recurring, g.possibleSystemicWeakness]),
    ).toEqual([
      ['broken_integrity_verification@retention-policy:3', 3, 0.75, true, true],
      ['broken_integrity_verification@retention-policy:4', 1, 0.25, false, false],
    ]);
    expect(groups[0].workflowCounts).toEqual({ 'wf-retention-sweep': 3 });
    expect(groups[0].evidenceIds).toEqual(['ev-1', 'ev-2', 'ev-3']);
    expect(groups[1].workflowCounts).toEqual({});
  });

  it('does not flag a systemic weakness for one evidence record', () => {
    const reg = registry();
    for (let i = 1; i <= 3; i++)
      classifyByRules(
        reg,
        reg.create(syntheticFinding({ findingId: `f${i}`, qaReviewId: `qa-${i}` }), qa).findingId,
        qa,
      );
    expect(analyzeRecurrence(reg.list(), 3)[0]).toMatchObject({
      recurring: true,
      possibleSystemicWeakness: false,
    });
  });
});

describe('audit history and reports', () => {
  it('detects incomplete or tampered audit history', () => {
    const reg = registry();
    const f = classifyByRules(reg, reg.create(syntheticFinding(), qa).findingId, qa);
    expect(verifyAuditTrail(f)).toEqual({ complete: true, issues: [] });
    const gap = { ...f, audit: [f.audit[0], { ...f.audit[1], sequence: 5 }] };
    expect(verifyAuditTrail(gap).issues).toEqual(['sequence gap at index 1 (found 5)']);
    expect(verifyAuditTrail({ ...f, audit: f.audit.slice(1) }).issues).toContain(
      'first event is not detection',
    );
    expect(verifyAuditTrail({ ...f, status: 'closed' }).issues).toEqual([
      'audit ends at classified, finding is closed',
    ]);
    const broken = {
      ...f,
      audit: [
        ...f.audit,
        {
          sequence: 2,
          at: NOW,
          actorId: 'x',
          action: 'closed',
          fromStatus: 'verified' as const,
          toStatus: 'closed' as const,
          details: '',
        },
      ],
      status: 'closed' as const,
    };
    expect(verifyAuditTrail(broken).issues).toEqual([
      'event 2 starts from verified, expected classified',
    ]);
  });

  it('generates a JSON report with references, priority, lifecycle and recurrence', () => {
    const reg = registry();
    const f = classifyByRules(reg, reg.create(syntheticFinding(), qa).findingId, qa);
    f.targetDate = '2026-11-01T00:00:00.000Z';
    const r = generateFindingsReport(reg, NOW);
    expect(r.notice).toMatch(/not Stellar ledger events/);
    expect(r.summary).toEqual({ total: 1, byStatus: { classified: 1 }, overdue: ['fnd-1'] });
    expect(r.findings[0]).toMatchObject({
      findingId: 'fnd-1',
      references: {
        samplingRunId: 'qa-2026-11-risk',
        qaReviewId: 'qa-rv-007',
        evidenceId: 'ev-synthetic-7',
        transactionHash: '7'.repeat(64),
        networkId: 'testnet',
        policy: 'retention-policy:3',
      },
      category: 'broken_integrity_verification',
      overdue: true,
      auditCheck: { complete: true },
    });
    expect(r.findings[0].priority.level).toBe('P1');
    expect(r.recurrence).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(r)).findings[0].audit).toHaveLength(2);
  });

  it('runs the demo', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    runDemo();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
