import {
  EvidenceRecord,
  RetentionPolicy,
  buildRetentionJsonReport,
  detectPolicyConflicts,
  findDuplicatePolicies,
  matchPolicies,
  resolveRetentionRequirements,
  simulateRetentionEvaluation,
  validateRetentionPolicy,
} from '../examples/compliance';

const TS = '2026-12-22T00:00:00.000Z';

function makePolicy(overrides: Partial<RetentionPolicy> = {}): RetentionPolicy {
  return {
    policyId: 'operational-retention',
    policyVersion: '1.0.0',
    status: 'active',
    priority: 10,
    scope: { evidenceCategories: ['transaction_evidence'] },
    retentionDurationDays: 365,
    deletionEligibility: 'deletion_requires_review',
    legalHoldInteraction: 'overridden_by_legal_hold',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    evidenceId: 'ev-synthetic-1',
    category: 'transaction_evidence',
    reference: { network: 'testnet', transactionHash: 'synthetic-tx-hash-0001' },
    collectedAt: '2026-06-01T00:00:00.000Z',
    legalHolds: [],
    ...overrides,
  };
}

describe('policy validation and duplicate detection', () => {
  test('flags invalid policies safely', () => {
    const invalid = makePolicy({
      policyVersion: 'not-semver',
      retentionDurationDays: 0,
      scope: { evidenceCategories: [] },
      effectiveFrom: 'not-a-date',
    });
    const issues = validateRetentionPolicy(invalid);
    const fields = issues.map((i) => i.field);
    expect(fields).toContain('policyVersion');
    expect(fields).toContain('retentionDurationDays');
    expect(fields).toContain('scope.evidenceCategories');
    expect(fields).toContain('effectiveFrom');

    const bounds = makePolicy({ minRetentionDays: 90, maxRetentionDays: 30 });
    expect(validateRetentionPolicy(bounds).map((i) => i.field)).toContain('minRetentionDays');

    expect(validateRetentionPolicy(makePolicy())).toEqual([]);
  });

  test('detects duplicate policy identifiers', () => {
    const a = makePolicy();
    const duplicates = findDuplicatePolicies([
      a,
      makePolicy(),
      makePolicy({ policyVersion: '2.0.0' }),
    ]);
    expect(duplicates).toHaveLength(1);
    expect(findDuplicatePolicies([a])).toEqual([]);
  });
});

describe('policy scope matching', () => {
  test('matches a single policy with an explanation', () => {
    const { matches, invalidPolicies } = matchPolicies(makeEvidence(), [makePolicy()]);
    expect(invalidPolicies).toEqual([]);
    expect(matches).toHaveLength(1);
    expect(matches[0].reasons.length).toBeGreaterThan(0);
    expect(matches[0].reasons.join(' ')).toContain('transaction_evidence');
  });

  test('matches multiple overlapping policies for the same evidence', () => {
    const investigation = makePolicy({
      policyId: 'investigation-retention',
      policyVersion: '1.2.0',
      priority: 50,
      retentionDurationDays: 730,
      scope: {
        evidenceCategories: ['transaction_evidence', 'account_evidence'],
        networks: ['testnet'],
      },
    });
    const { matches } = matchPolicies(makeEvidence(), [makePolicy(), investigation]);
    expect(matches).toHaveLength(2);
  });

  test('excludes policies outside the evidence category or network', () => {
    const otherCategory = makePolicy({ scope: { evidenceCategories: ['account_evidence'] } });
    const otherNetwork = makePolicy({
      scope: { evidenceCategories: ['transaction_evidence'], networks: ['mainnet'] },
    });
    const { matches } = matchPolicies(makeEvidence(), [otherCategory, otherNetwork]);
    expect(matches).toHaveLength(0);
  });

  test('excludes policies not effective at evidence collection time', () => {
    const notYet = makePolicy({ effectiveFrom: '2026-07-01T00:00:00.000Z' });
    const expired = makePolicy({ effectiveTo: '2026-05-01T00:00:00.000Z' });
    const { matches } = matchPolicies(makeEvidence(), [notYet, expired, makePolicy()]);
    expect(matches.map((m) => m.policy.policyId)).toEqual(['operational-retention']);
  });

  test('supports transaction-level and account-level scope references', () => {
    const txScoped = makePolicy({
      policyId: 'tx-scoped',
      scope: {
        evidenceCategories: ['transaction_evidence'],
        transactionRefs: ['synthetic-tx-hash-0001'],
      },
    });
    const acctScoped = makePolicy({
      policyId: 'acct-scoped',
      scope: { evidenceCategories: ['transaction_evidence'], accountRefs: ['GBSYNTHETIC'] },
    });
    const evidence = makeEvidence({
      reference: {
        network: 'testnet',
        transactionHash: 'synthetic-tx-hash-0001',
        accountRef: 'GBSYNTHETIC',
      },
    });
    const { matches } = matchPolicies(evidence, [txScoped, acctScoped]);
    expect(matches.map((m) => m.policy.policyId).sort()).toEqual(['acct-scoped', 'tx-scoped']);
  });
});

describe('conflict detection', () => {
  test('reports retention duration and scope overlap conflicts', () => {
    const longer = makePolicy({ retentionDurationDays: 730 });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [makePolicy(), longer]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    const kinds = conflicts.map((c) => c.conflictKind);
    expect(kinds).toContain('retention_duration_mismatch');
    expect(kinds).toContain('scope_overlap');
    expect(conflicts.every((c) => c.explanation.length > 0)).toBe(true);
  });

  test('reports conflicting min and max retention bounds as unresolved', () => {
    const withMin = makePolicy({ minRetentionDays: 800 });
    const withMax = makePolicy({ policyId: 'capped', maxRetentionDays: 90 });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [withMin, withMax]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    const bounds = conflicts.find((c) => c.conflictKind === 'retention_bounds_violation');
    expect(bounds).toBeDefined();
    expect(bounds?.unresolved).toBe(true);
  });

  test('reports conflicting policy versions of the same policy id', () => {
    const v1 = makePolicy();
    const v2 = makePolicy({ policyVersion: '2.0.0' });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [v1, v2]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    const versionConflict = conflicts.find((c) => c.conflictKind === 'policy_version_conflict');
    expect(versionConflict?.unresolved).toBe(true);
  });

  test('reports deletion eligibility conflicts', () => {
    const permissive = makePolicy({
      policyId: 'permissive',
      deletionEligibility: 'deletion_allowed',
    });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [makePolicy(), permissive]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    expect(conflicts.map((c) => c.conflictKind)).toContain('deletion_eligibility_conflict');
  });

  test('legal hold overrides ordinary deletion rules', () => {
    const permissive = makePolicy({
      policyId: 'permissive',
      deletionEligibility: 'deletion_allowed',
    });
    const evidence = makeEvidence({
      legalHolds: [{ holdId: 'hold-1', active: true, description: 'litigation hold' }],
    });
    const { matches } = matchPolicies(evidence, [permissive]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    const holdConflict = conflicts.find((c) => c.conflictKind === 'legal_hold_deletion_conflict');
    expect(holdConflict).toBeDefined();
    expect(holdConflict?.explanation).toContain('hold-1');

    const resolution = resolveRetentionRequirements(evidence, matches, conflicts, undefined, TS);
    expect(resolution.deletionPermitted).toBe(false);
    expect(resolution.explanation).toContain('legal hold');
  });

  test('inactive legal holds do not trigger hold conflicts', () => {
    const permissive = makePolicy({
      policyId: 'permissive',
      deletionEligibility: 'deletion_allowed',
    });
    const evidence = makeEvidence({
      legalHolds: [{ holdId: 'hold-2', active: false, description: 'released hold' }],
    });
    const { matches } = matchPolicies(evidence, [permissive]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    expect(conflicts.map((c) => c.conflictKind)).not.toContain('legal_hold_deletion_conflict');
  });
});

describe('conflict resolution', () => {
  test('resolves via configured highest-priority rule and preserves all policies', () => {
    const investigation = makePolicy({ policyId: 'investigation-retention', priority: 50 });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [makePolicy(), investigation]);
    const resolution = resolveRetentionRequirements(evidence, matches, [], undefined, TS);
    expect(resolution.governingPolicy?.policyId).toBe('investigation-retention');
    expect(resolution.appliedRule).toBe('highest_policy_priority');
    expect(resolution.allApplicablePolicyRefs).toHaveLength(2);
    expect(resolution.explanation).toContain('All applicable policies were preserved');
  });

  test('shortest retention rule is honored when explicitly configured', () => {
    const longer = makePolicy({ policyId: 'longer', retentionDurationDays: 730 });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [makePolicy(), longer]);
    const resolution = resolveRetentionRequirements(
      evidence,
      matches,
      [],
      { rules: ['shortest_retention_wins'], fallback: 'manual_review_required' },
      TS,
    );
    expect(resolution.retentionDays).toBe(365);
    expect(resolution.appliedRule).toBe('shortest_retention_wins');
  });

  test('unresolved conflicts force manual review instead of picking a winner', () => {
    const withMin = makePolicy({ minRetentionDays: 800 });
    const withMax = makePolicy({ policyId: 'capped', maxRetentionDays: 90 });
    const evidence = makeEvidence();
    const { matches } = matchPolicies(evidence, [withMin, withMax]);
    const conflicts = detectPolicyConflicts(evidence, matches);
    const resolution = resolveRetentionRequirements(evidence, matches, conflicts, undefined, TS);
    expect(resolution.appliedRule).toBe('manual_review_required');
    expect(resolution.governingPolicy).toBeNull();
    expect(resolution.allApplicablePolicyRefs).toHaveLength(2);
  });

  test('no matching policy forces manual review', () => {
    const resolution = resolveRetentionRequirements(makeEvidence(), [], [], undefined, TS);
    expect(resolution.appliedRule).toBe('manual_review_required');
    expect(resolution.explanation).toContain('No applicable retention policy');
  });
});

describe('policy simulation and reporting', () => {
  test('simulation does not mutate input records', () => {
    const evidence = makeEvidence();
    const policies = [
      makePolicy(),
      makePolicy({ policyId: 'investigation-retention', retentionDurationDays: 730 }),
    ];
    const evidenceSnapshot = JSON.stringify(evidence);
    const policySnapshots = policies.map((p) => JSON.stringify(p));

    simulateRetentionEvaluation(evidence, policies, { timestamp: TS });

    expect(JSON.stringify(evidence)).toBe(evidenceSnapshot);
    policies.forEach((p, i) => expect(JSON.stringify(p)).toBe(policySnapshots[i]));
  });

  test('simulation is deterministic across repeated runs', () => {
    const evidence = makeEvidence();
    const policies = [
      makePolicy(),
      makePolicy({ policyId: 'investigation-retention', priority: 50 }),
    ];
    const runSimulation = () => simulateRetentionEvaluation(evidence, policies, { timestamp: TS });
    const first = JSON.stringify(runSimulation());
    const second = JSON.stringify(runSimulation());
    expect(second).toBe(first);
  });

  test('simulation produces an audit trail and JSON report', () => {
    const evidence = makeEvidence({
      legalHolds: [{ holdId: 'hold-1', active: true, description: 'litigation hold' }],
    });
    const permissive = makePolicy({
      policyId: 'permissive',
      deletionEligibility: 'deletion_allowed',
    });
    const simulation = simulateRetentionEvaluation(evidence, [makePolicy(), permissive], {
      timestamp: TS,
    });
    const kinds = simulation.auditEvents.map((e) => e.kind);
    expect(kinds).toContain('evaluation_requested');
    expect(kinds).toContain('policies_matched');
    expect(kinds).toContain('conflicts_detected');
    // The final event records either a resolution decision or an explicit
    // unresolved-conflict report; neither kind is silently omitted.
    expect(kinds.slice(-1)[0]).toMatch(/^(resolution_decided|unresolved_conflict_reported)$/);
    expect(simulation.auditEvents.every((e) => e.timestamp === TS)).toBe(true);

    const report = buildRetentionJsonReport(evidence, simulation);
    expect(report.evidenceId).toBe('ev-synthetic-1');
    expect(report.transactionHash).toBe('synthetic-tx-hash-0001');
    expect(report.network).toBe('testnet');
    expect(report.applicablePolicies).toHaveLength(2);
    expect(report.conflicts.length).toBeGreaterThan(0);
    expect(report.resolution.deletionPermitted).toBe(false);
    expect(report.auditEventIds).toHaveLength(simulation.auditEvents.length);
  });

  test('policy version changes are visible in evaluation results', () => {
    const v1 = makePolicy();
    const v2 = makePolicy({ policyVersion: '2.0.0' });
    const evidence = makeEvidence();
    const simulation = simulateRetentionEvaluation(evidence, [v1, v2], { timestamp: TS });
    expect(
      simulation.matchedPolicies.map((m) => `${m.policy.policyId}@${m.policy.policyVersion}`),
    ).toEqual(
      expect.arrayContaining(['operational-retention@1.0.0', 'operational-retention@2.0.0']),
    );
    expect(
      simulation.conflicts.map((c) => c.conflictKind),
    ).toContain('policy_version_conflict');
  });

  test('invalid policies are reported rather than silently evaluated', () => {
    const invalid = makePolicy({ retentionDurationDays: -5 });
    const simulation = simulateRetentionEvaluation(makeEvidence(), [invalid], { timestamp: TS });
    expect(simulation.matchedPolicies).toHaveLength(0);
    expect(
      simulation.auditEvents.some((e) => e.detail.includes('Invalid policies excluded')),
    ).toBe(true);
  });
});
