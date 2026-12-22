import {
  EvidenceRecord,
  RetentionPolicy,
  approveMigration,
  assessEvidenceImpact,
  buildMigrationJsonReport,
  buildMigrationPlan,
  calculateExpiration,
  cancelMigration,
  comparePolicies,
  detectStaleMigration,
  executeMigration,
  verifyMigration,
} from '../examples/compliance';
import { MigrationApprovalError } from '../examples/compliance/retention-migration-approval';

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
    assignedPolicyId: 'operational-retention',
    assignedPolicyVersion: '1.0.0',
    legalHolds: [],
    policyHistory: [
      {
        policyId: 'operational-retention',
        policyVersion: '1.0.0',
        assignedAt: '2026-06-01T00:00:00.000Z',
        reason: 'initial assignment',
      },
    ],
    ...overrides,
  };
}

function buildPlanFor(
  records: EvidenceRecord[],
  current: RetentionPolicy,
  proposed: RetentionPolicy,
  migrationId = 'migration-2026-001',
) {
  const comparison = comparePolicies(current, proposed);
  const assessments = assessEvidenceImpact(records, current, proposed);
  const plan = buildMigrationPlan(migrationId, TS, current, proposed, comparison, assessments);
  return { comparison, assessments, plan };
}

describe('policy comparison', () => {
  test('summarizes differences between current and proposed policies', () => {
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 545 });
    const comparison = comparePolicies(current, proposed);
    expect(comparison.currentPolicyRef).toBe('operational-retention@1.0.0');
    expect(comparison.proposedPolicyRef).toBe('operational-retention@2.0.0');
    expect(comparison.differences.map((d) => d.field)).toContain('retentionDurationDays');
    expect(comparison.summary).toContain('1 differences');
  });

  test('identical policies produce no differences', () => {
    const comparison = comparePolicies(makePolicy(), makePolicy());
    expect(comparison.differences).toEqual([]);
    expect(comparison.summary).toContain('matches current policy');
  });

  test('detects scope and legal hold interaction changes', () => {
    const proposed = makePolicy({
      policyVersion: '2.0.0',
      scope: { evidenceCategories: ['transaction_evidence', 'account_evidence'] },
      legalHoldInteraction: 'independent_of_legal_hold',
      deletionEligibility: 'deletion_allowed',
    });
    const comparison = comparePolicies(makePolicy(), proposed);
    const fields = comparison.differences.map((d) => d.field);
    expect(fields).toContain('scope');
    expect(fields).toContain('legalHoldInteraction');
    expect(fields).toContain('deletionEligibility');
    expect(comparison.changedCategories).toEqual(['account_evidence']);
  });
});

describe('evidence impact assessment', () => {
  test('distinguishes extended and shortened retention with recalculated expirations', () => {
    const records = [makeEvidence(), makeEvidence({ evidenceId: 'ev-synthetic-2' })];
    const current = makePolicy();

    const extended = assessEvidenceImpact(
      records,
      current,
      makePolicy({ retentionDurationDays: 730 }),
    );
    expect(extended.every((a) => a.impactKind === 'retention_extended')).toBe(true);

    const shortened = assessEvidenceImpact(
      records,
      current,
      makePolicy({ retentionDurationDays: 30 }),
    );
    expect(shortened.every((a) => a.impactKind === 'retention_shortened')).toBe(true);

    expect(extended[0].currentExpiration).toBe(
      calculateExpiration(records[0].collectedAt, current),
    );
    expect(Date.parse(extended[0].proposedExpiration as string)).toBeGreaterThan(
      Date.parse(extended[0].currentExpiration as string),
    );
  });

  test('tracks deletion eligibility deltas and legal hold exceptions', () => {
    const current = makePolicy({ deletionEligibility: 'deletion_allowed' });
    const holdRecord = makeEvidence({
      evidenceId: 'ev-hold',
      legalHolds: [{ holdId: 'hold-1', active: true, description: 'litigation' }],
    });
    const assessments = assessEvidenceImpact(
      [makeEvidence({ evidenceId: 'ev-plain' }), holdRecord],
      current,
      makePolicy({ policyVersion: '2.0.0', deletionEligibility: 'deletion_requires_review' }),
    );
    const plain = assessments.find((a) => a.evidenceId === 'ev-plain');
    const held = assessments.find((a) => a.evidenceId === 'ev-hold');
    expect(plain?.noLongerEligibleForDeletion).toBe(true);
    expect(plain?.newlyEligibleForDeletion).toBe(false);
    expect(held?.affectedByActiveLegalHold).toBe(true);
    expect(held?.newlyEligibleForDeletion).toBe(false);
  });

  test('shortened retention under an active legal hold requires manual review', () => {
    const held = makeEvidence({
      evidenceId: 'ev-hold-shorten',
      legalHolds: [{ holdId: 'hold-2', active: true, description: 'litigation' }],
    });
    const assessments = assessEvidenceImpact(
      [held],
      makePolicy(),
      makePolicy({ retentionDurationDays: 30 }),
    );
    expect(assessments[0].impactKind).toBe('manual_review_required');
    expect(assessments[0].affectedByActiveLegalHold).toBe(true);
  });

  test('records outside the policy scope are not assessed', () => {
    const records = [
      makeEvidence(),
      makeEvidence({ evidenceId: 'ev-out-of-scope', category: 'account_evidence' }),
    ];
    const current = makePolicy({ scope: { evidenceCategories: ['transaction_evidence'] } });
    const proposed = makePolicy({ scope: { evidenceCategories: ['transaction_evidence'] } });
    const assessments = assessEvidenceImpact(records, current, proposed);
    expect(assessments.map((a) => a.evidenceId)).not.toContain('ev-out-of-scope');
  });
});

describe('dry-run migration planning', () => {
  test('produces a deterministic plan grouped by impact', () => {
    const records = [
      makeEvidence(),
      makeEvidence({ evidenceId: 'ev-synthetic-2', collectedAt: '2026-07-01T00:00:00.000Z' }),
      makeEvidence({
        evidenceId: 'ev-hold',
        legalHolds: [{ holdId: 'hold-1', active: true, description: 'litigation' }],
      }),
    ];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 545 });

    const first = buildPlanFor(records, current, proposed);
    const second = buildPlanFor(records, current, proposed);
    expect(JSON.stringify(first.plan)).toBe(JSON.stringify(second.plan));

    expect(first.plan.status).toBe('pending_approval');
    expect(first.plan.affectedRecords).toBe(3);
    expect(first.plan.extendedRetentionEvidenceIds).toHaveLength(3);
    expect(first.plan.shortenedRetentionEvidenceIds).toHaveLength(0);
    expect(first.plan.legalHoldEvidenceIds).toEqual(['ev-hold']);
    const stepIds = first.plan.steps.map((s) => s.stepId);
    expect(stepIds).toEqual([...stepIds].sort());
    const holdStep = first.plan.steps.find((s) => s.evidenceId === 'ev-hold');
    expect(holdStep?.stepKind).toBe('flag_legal_hold_exception');
  });

  test('never deletes evidence and preserves manual review flags', () => {
    const held = makeEvidence({
      evidenceId: 'ev-hold',
      legalHolds: [{ holdId: 'hold-1', active: true, description: 'litigation' }],
    });
    const current = makePolicy({ deletionEligibility: 'deletion_allowed' });
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 30 });
    const { plan } = buildPlanFor([held], current, proposed);
    expect(plan.manualReviewEvidenceIds).toContain('ev-hold');
    expect(plan.steps.every((s) => s.stepKind !== 'delete_evidence')).toBe(true);
  });
});

describe('approval and execution safeguards', () => {
  test('rejects execution without explicit approval', () => {
    const records = [makeEvidence()];
    const { plan } = buildPlanFor(records, makePolicy(), makePolicy({ policyVersion: '2.0.0' }));
    expect(() =>
      executeMigration(plan, {
        currentPolicy: makePolicy(),
        proposedPolicy: makePolicy({ policyVersion: '2.0.0' }),
        evidenceRecords: records,
        timestamp: TS,
      }),
    ).toThrow(MigrationApprovalError);
  });

  test('record approvals and executes approved plans', () => {
    const records = [makeEvidence(), makeEvidence({ evidenceId: 'ev-synthetic-2' })];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 545 });
    const { plan } = buildPlanFor(records, current, proposed);

    const approved = approveMigration(plan, { approvedBy: 'lead-carol', approvedAt: TS });
    expect(approved.status).toBe('approved');
    expect(approved.approvedBy).toBe('lead-carol');

    const execution = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: records,
      timestamp: TS,
    });
    expect(execution.result.status).toBe('executed');
    expect(execution.result.appliedEvidenceIds).toEqual(['ev-synthetic-1', 'ev-synthetic-2']);
    expect(execution.result.failures).toEqual([]);
    expect(execution.plan.status).toBe('executed');

    for (const record of execution.result.updatedRecords) {
      expect(record.assignedPolicyId).toBe('operational-retention');
      expect(record.assignedPolicyVersion).toBe('2.0.0');
      expect(record.expirationTimestamp).toBe(calculateExpiration(record.collectedAt, proposed));
      expect(record.policyHistory?.length).toBe(2);
      expect(record.policyHistory?.[1].reason).toContain('migration migration-2026-001');
    }
  });

  test('rejects duplicate execution attempts and finished-plan approval', () => {
    const records = [makeEvidence()];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0' });
    const approved = approveMigration(buildPlanFor(records, current, proposed).plan, {
      approvedBy: 'lead-carol',
      approvedAt: TS,
    });
    const first = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: records,
      timestamp: TS,
    });
    expect(() =>
      executeMigration(first.plan, {
        currentPolicy: current,
        proposedPolicy: proposed,
        evidenceRecords: records,
        timestamp: TS,
      }),
    ).toThrow(MigrationApprovalError);
    expect(() => approveMigration(first.plan, { approvedBy: 'x', approvedAt: TS })).toThrow(
      MigrationApprovalError,
    );
  });

  test('supports cancellation of pending plans', () => {
    const records = [makeEvidence()];
    const { plan } = buildPlanFor(records, makePolicy(), makePolicy({ policyVersion: '2.0.0' }));
    expect(cancelMigration(plan, 'policy withdrawn').status).toBe('cancelled');
    expect(() =>
      approveMigration(cancelMigration(plan, 'policy withdrawn'), {
        approvedBy: 'x',
        approvedAt: TS,
      }),
    ).toThrow(MigrationApprovalError);
  });

  test('flags stale plans when inputs change after approval', () => {
    const records = [makeEvidence()];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0' });
    const { assessments, plan } = buildPlanFor(records, current, proposed);
    const approved = approveMigration(plan, { approvedBy: 'lead-carol', approvedAt: TS });

    expect(
      detectStaleMigration(approved, {
        currentPolicy: current,
        proposedPolicy: proposed,
        evidenceRecords: records,
        assessments,
      }),
    ).toBe(false);

    expect(
      detectStaleMigration(approved, {
        currentPolicy: current,
        proposedPolicy: makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 999 }),
        evidenceRecords: records,
        assessments,
      }),
    ).toBe(true);

    expect(
      detectStaleMigration(approved, {
        currentPolicy: current,
        proposedPolicy: proposed,
        evidenceRecords: [...records, makeEvidence({ evidenceId: 'ev-new' })],
        assessments,
      }),
    ).toBe(true);
  });

  test('reports partial migration failures without aborting remaining steps', () => {
    const records = [
      makeEvidence(),
      makeEvidence({ evidenceId: 'ev-synthetic-2' }),
      makeEvidence({ evidenceId: 'ev-synthetic-3' }),
    ];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0' });
    const approved = approveMigration(buildPlanFor(records, current, proposed).plan, {
      approvedBy: 'lead-carol',
      approvedAt: TS,
    });
    const execution = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: records,
      timestamp: TS,
      failEvidenceIds: ['ev-synthetic-2'],
    });
    expect(execution.result.status).toBe('partially_executed');
    expect(execution.result.appliedEvidenceIds).toEqual(['ev-synthetic-1', 'ev-synthetic-3']);
    expect(execution.result.failures).toEqual([
      { evidenceId: 'ev-synthetic-2', reason: 'simulated partial migration failure' },
    ]);
  });

  test('missing evidence records during execution are reported as failures', () => {
    const records = [makeEvidence()];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0' });
    const approved = approveMigration(buildPlanFor(records, current, proposed).plan, {
      approvedBy: 'lead-carol',
      approvedAt: TS,
    });
    const execution = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: [],
      timestamp: TS,
    });
    expect(execution.result.status).toBe('failed');
    expect(execution.result.failures[0].reason).toBe('evidence record missing');
  });
});

describe('post-migration verification and reporting', () => {
  test('verifies migrated records and detects inconsistencies', () => {
    const records = [makeEvidence(), makeEvidence({ evidenceId: 'ev-synthetic-2' })];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 545 });
    const approved = approveMigration(buildPlanFor(records, current, proposed).plan, {
      approvedBy: 'lead-carol',
      approvedAt: TS,
    });
    const execution = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: records,
      timestamp: TS,
    });

    const verification = verifyMigration(
      execution.plan,
      execution.result,
      proposed,
      execution.result.updatedRecords,
      TS,
    );
    expect(verification.consistent).toBe(true);
    expect(verification.migratedRecordCount).toBe(2);
    expect(verification.findings).toEqual([]);

    const tampered = execution.result.updatedRecords.map((r) =>
      r.evidenceId === 'ev-synthetic-2' ? { ...r, assignedPolicyVersion: '1.0.0' } : r,
    );
    const tamperedVerification = verifyMigration(
      execution.plan,
      execution.result,
      proposed,
      tampered,
      TS,
    );
    expect(tamperedVerification.consistent).toBe(false);
    expect(tamperedVerification.findings.map((f) => f.check)).toContain('policy_version_mismatch');

    const missingOne = execution.result.updatedRecords.slice(0, 1);
    const missingVerification = verifyMigration(
      execution.plan,
      execution.result,
      proposed,
      missingOne,
      TS,
    );
    expect(missingVerification.findings.map((f) => f.check)).toContain('not_migrated');
  });

  test('detects skipped records flagged for legal hold exceptions', () => {
    const held = makeEvidence({
      evidenceId: 'ev-hold',
      legalHolds: [{ holdId: 'hold-1', active: true, description: 'litigation' }],
    });
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 545 });
    const approved = approveMigration(buildPlanFor([held], current, proposed).plan, {
      approvedBy: 'lead-carol',
      approvedAt: TS,
    });
    const execution = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: [held],
      timestamp: TS,
    });
    expect(execution.result.appliedEvidenceIds).toEqual([]);
    expect(execution.result.skippedEvidenceIds).toEqual(['ev-hold']);
    const verification = verifyMigration(execution.plan, execution.result, proposed, [held], TS);
    expect(verification.consistent).toBe(true);
    expect(verification.skippedRecordCount).toBe(1);
  });

  test('generates a complete JSON migration report', () => {
    const records = [makeEvidence()];
    const current = makePolicy();
    const proposed = makePolicy({ policyVersion: '2.0.0', retentionDurationDays: 545 });
    const { plan } = buildPlanFor(records, current, proposed);
    const approved = approveMigration(plan, { approvedBy: 'lead-carol', approvedAt: TS });
    const execution = executeMigration(approved, {
      currentPolicy: current,
      proposedPolicy: proposed,
      evidenceRecords: records,
      timestamp: TS,
    });
    const verification = verifyMigration(
      execution.plan,
      execution.result,
      proposed,
      execution.result.updatedRecords,
      TS,
    );
    const report = buildMigrationJsonReport(execution.plan, execution.result, verification);
    expect(report.migrationId).toBe('migration-2026-001');
    expect(report.currentPolicyRef).toBe('operational-retention@1.0.0');
    expect(report.proposedPolicyRef).toBe('operational-retention@2.0.0');
    expect(report.affectedRecordCount).toBe(1);
    expect(report.retentionChanges.extended).toEqual(['ev-synthetic-1']);
    expect(report.approval.approvedBy).toBe('lead-carol');
    expect(report.execution?.status).toBe('executed');
    expect(report.verification?.consistent).toBe(true);

    const dryRunReport = buildMigrationJsonReport(plan, null, null);
    expect(dryRunReport.execution).toBeNull();
    expect(dryRunReport.verification).toBeNull();
    expect(JSON.stringify(dryRunReport)).toContain('migration-2026-001');
  });
});
