import {
  APPLICATION_ONLY_DISCLAIMER,
  DEFAULT_RETENTION_POLICIES,
  DeletionGate,
  LegalHoldManager,
  RetentionAuditTrail,
  RetentionLedger,
  RetentionPolicyError,
  RetentionPolicyRegistry,
  addDurationUtc,
  calculateRetentionDates,
  formatRetentionReportAsJson,
  formatRetentionReportAsMarkdown,
} from '../examples/compliance-evidence-retention-legal-hold';
import { RetentionReport } from '../examples/compliance-evidence-retention-legal-hold/report-generator';
import { DeletionRequest, RetentionEvidenceInput, RetentionPolicy } from '../examples/compliance-evidence-retention-legal-hold/types';

const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const TX_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const AS_OF = '2026-12-21T13:00:00.000Z';

const txPolicy = DEFAULT_RETENTION_POLICIES.find((p) => p.policyId === 'pol-tx-records-v1') as RetentionPolicy;
const snapshotPolicy = DEFAULT_RETENTION_POLICIES.find(
  (p) => p.policyId === 'pol-account-snapshots-v1',
) as RetentionPolicy;

function makeEvidence(overrides: Partial<RetentionEvidenceInput> = {}): RetentionEvidenceInput {
  return {
    evidenceId: 'ev-1',
    evidenceCategory: 'transaction_record',
    accountRefs: [ACCOUNT],
    transactionHash: TX_HASH,
    createdAt: '2026-01-31T10:30:00.000Z',
    ...overrides,
  };
}

function makeRequest(overrides: Partial<DeletionRequest> = {}): DeletionRequest {
  return {
    requestId: 'del-1',
    evidenceId: 'ev-1',
    requestedBy: 'officer-1',
    requesterRole: 'compliance_officer',
    requestedAt: AS_OF,
    reason: 'Policy-governed cleanup',
    authorizationReference: 'AUTH-DEL-1',
    ...overrides,
  };
}

describe('retention policy models and registry', () => {
  test('validates policies and supports distinct policies per evidence category', () => {
    const registry = new RetentionPolicyRegistry();
    expect(registry.getActivePolicy('transaction_record')?.retentionDuration).toBe(7);
    expect(registry.getActivePolicy('account_balance')?.retentionDuration).toBe(3);
    expect(() =>
      registry.addPolicy({ ...txPolicy, policyId: 'invalid', retentionDuration: 0 }),
    ).toThrow(RetentionPolicyError);
    expect(() => registry.addPolicy(txPolicy)).toThrow(/already exists/);
  });

  test('supersedes an active policy without mutating previous policy versions', () => {
    const registry = new RetentionPolicyRegistry([txPolicy]);
    const replacement: RetentionPolicy = {
      ...txPolicy,
      policyId: 'pol-tx-records-v2',
      policyVersion: '2.0.0',
      retentionDuration: 10,
      policyEffectiveDate: '2026-06-01T00:00:00.000Z',
    };
    registry.supersedePolicy(txPolicy.policyId, replacement);
    expect(registry.getActivePolicy('transaction_record')?.policyVersion).toBe('2.0.0');
    expect(registry.getPolicy(txPolicy.policyId)?.policyStatus).toBe('superseded');
    expect(registry.getPolicy(txPolicy.policyId)?.retentionDuration).toBe(7);
  });
});

describe('retention date calculation', () => {
  test('adds UTC durations with calendar month clamping', () => {
    expect(addDurationUtc(new Date('2026-01-31T10:30:00.000Z'), 1, 'months').toISOString()).toBe(
      '2026-02-28T10:30:00.000Z',
    );
    expect(addDurationUtc(new Date('2024-02-29T00:00:00.000Z'), 1, 'years').toISOString()).toBe(
      '2025-02-28T00:00:00.000Z',
    );
    expect(addDurationUtc(new Date('2026-01-01T00:00:00.000Z'), 48, 'hours').toISOString()).toBe(
      '2026-01-03T00:00:00.000Z',
    );
    expect(addDurationUtc(new Date('2026-01-01T00:00:00.000Z'), 10, 'days').toISOString()).toBe(
      '2026-01-11T00:00:00.000Z',
    );
  });

  test('uses policy effective date for pre-policy records and handles missing or invalid timestamps', () => {
    const prePolicy = calculateRetentionDates(
      makeEvidence({ createdAt: '2019-05-01T00:00:00.000Z' }),
      txPolicy,
    );
    expect(prePolicy.calculable).toBe(true);
    expect(prePolicy.startDateBasis).toBe('policy_effective_date');
    expect(prePolicy.retentionStartDate).toBe('2025-01-01T00:00:00.000Z');
    expect(prePolicy.expirationDate).toBe('2032-01-01T00:00:00.000Z');

    const observedFallback = calculateRetentionDates(
      makeEvidence({ createdAt: null, observedAt: '2026-02-01T12:00:00.000Z' }),
      txPolicy,
    );
    expect(observedFallback.startDateBasis).toBe('observed_at');
    expect(observedFallback.expirationDate).toBe('2033-02-01T12:00:00.000Z');

    const invalid = calculateRetentionDates(
      makeEvidence({ createdAt: 'not-a-date', observedAt: null }),
      txPolicy,
    );
    expect(invalid.calculable).toBe(false);
    expect(invalid.startDateBasis).toBe('missing_timestamp');
    expect(invalid.expirationDate).toBeUndefined();
  });

  test('freezes calculated expiration dates when a policy is updated', () => {
    const audit = new RetentionAuditTrail();
    const ledger = new RetentionLedger(audit);
    const evidence = makeEvidence();
    const first = ledger.freezeAssignment(evidence, txPolicy, AS_OF, 'retention-engine');
    const v2: RetentionPolicy = { ...txPolicy, policyId: 'pol-tx-v2', policyVersion: '2.0.0', retentionDuration: 10 };
    const frozen = ledger.freezeAssignment(evidence, v2, '2026-12-22T00:00:00.000Z', 'retention-engine');
    expect(frozen.expirationDate).toBe(first.expirationDate);
    expect(frozen.policyVersion).toBe('1.0.0');
    expect(audit.list().some((d) => d.kind === 'assignment_frozen')).toBe(true);

    const reassigned = ledger.reassignWithAuthorization(
      evidence.evidenceId,
      v2,
      evidence,
      'Approved migration under policy v2',
      '2026-12-22T01:00:00.000Z',
      'records-manager',
    );
    expect(reassigned.policyVersion).toBe('2.0.0');
    expect(reassigned.expirationDate).not.toBe(first.expirationDate);
    expect(reassigned.reassignmentReason).toContain('Approved migration');
    expect(() =>
      ledger.reassignWithAuthorization(evidence.evidenceId, v2, evidence, '', '2026-12-22T01:00:00.000Z', ''),
    ).toThrow(RetentionPolicyError);
    expect(ledger.isExpired(evidence.evidenceId, '2040-01-01T00:00:00.000Z')).toBe(true);
  });
});

describe('legal hold management', () => {
  test('creates, activates, releases, and matches holds by evidence, account, and transaction', () => {
    const audit = new RetentionAuditTrail();
    const manager = new LegalHoldManager(audit);
    const draft = manager.createHold({
      holdId: 'hold-1',
      reason: 'Investigation',
      createdAt: '2026-10-01T00:00:00.000Z',
      createdBy: 'counsel',
      authorization: { caseId: 'CASE-1', approver: 'general-counsel', approvalReference: 'AUTH-1' },
      evidenceIds: ['ev-1'],
      accountRefs: [ACCOUNT],
    });
    expect(draft.status).toBe('draft');
    expect(manager.activeHoldsForEvidence('ev-1')).toHaveLength(0);

    const active = manager.activateHold('hold-1', '2026-10-02T00:00:00.000Z', 'general-counsel', 'Opened');
    expect(active.status).toBe('active');
    expect(manager.activeHoldsForEvidence('ev-1')).toHaveLength(1);
    expect(manager.activeHoldsForEvidence('ev-other', makeEvidence())).toHaveLength(1);
    expect(() =>
      manager.activateHold('hold-1', '2026-10-03T00:00:00.000Z', 'general-counsel', 'duplicate'),
    ).toThrow(RetentionPolicyError);

    const released = manager.releaseHold(
      'hold-1',
      '2026-11-01T00:00:00.000Z',
      'general-counsel',
      'Case closed',
    );
    expect(released.status).toBe('released');
    expect(released.history.map((h) => h.eventType)).toEqual(['created', 'activated', 'released']);
    expect(manager.activeHoldsForEvidence('ev-1')).toHaveLength(0);
    expect(audit.forHold('hold-1')).toHaveLength(3);
  });

  test('rejects incomplete hold metadata and empty associations', () => {
    const manager = new LegalHoldManager();
    expect(() =>
      manager.createHold({
        holdId: 'hold-x',
        reason: 'Investigation',
        createdAt: AS_OF,
        createdBy: 'counsel',
        authorization: { approver: '', approvalReference: 'AUTH' },
        evidenceIds: ['ev-1'],
      }),
    ).toThrow(RetentionPolicyError);
    expect(() =>
      manager.createHold({
        holdId: 'hold-x',
        reason: 'Investigation',
        createdAt: AS_OF,
        createdBy: 'counsel',
        authorization: { approver: 'gc', approvalReference: 'AUTH' },
      }),
    ).toThrow(/must reference at least one/);
  });
});

describe('deletion eligibility and audit trail', () => {
  test('distinguishes expiration from deletion and blocks expired records under active legal hold', () => {
    const audit = new RetentionAuditTrail();
    const ledger = new RetentionLedger(audit);
    const holds = new LegalHoldManager(audit);
    const gate = new DeletionGate(holds, audit);

    const expiredEvidence = makeEvidence({
      evidenceId: 'ev-expired',
      evidenceCategory: 'account_balance',
      createdAt: '2020-01-01T00:00:00.000Z',
    });
    const assignment = ledger.freezeAssignment(expiredEvidence, snapshotPolicy, AS_OF, 'engine');
    const policy = snapshotPolicy;
    const asOfAfterExpiration = '2028-06-01T00:00:00.000Z';
    expect(ledger.isExpired('ev-expired', asOfAfterExpiration)).toBe(true);

    holds.createHold({
      holdId: 'hold-active',
      reason: 'Litigation hold',
      createdAt: '2027-01-01T00:00:00.000Z',
      createdBy: 'counsel',
      authorization: { approver: 'gc', approvalReference: 'AUTH-H' },
      evidenceIds: ['ev-expired'],
      activateImmediately: true,
    });

    const blocked = gate.evaluateDeletion(
      makeRequest({ requestId: 'del-blocked', evidenceId: 'ev-expired', requestedAt: asOfAfterExpiration }),
      expiredEvidence,
      policy,
      assignment,
      asOfAfterExpiration,
    );
    expect(blocked.isExpired).toBe(true);
    expect(blocked.eligibleForDeletion).toBe(false);
    expect(blocked.decision).toBe('denied');
    expect(blocked.applicableHoldIds).toEqual(['hold-active']);
    expect(blocked.explanation).toContain('Expiration is not deletion');
    expect(() => gate.executeDeletion(blocked, 'officer-1', asOfAfterExpiration)).toThrow(
      /not authorized/,
    );

    holds.releaseHold('hold-active', '2028-07-01T00:00:00.000Z', 'gc', 'Released');
    const releaseAsOf = '2028-07-02T00:00:00.000Z';
    const needsAuth = gate.evaluateDeletion(
      makeRequest({
        requestId: 'del-no-auth',
        evidenceId: 'ev-expired',
        requestedAt: releaseAsOf,
        authorizationReference: undefined,
      }),
      expiredEvidence,
      policy,
      assignment,
      releaseAsOf,
    );
    expect(needsAuth.decision).toBe('requires_authorization');

    const badRole = gate.evaluateDeletion(
      makeRequest({
        requestId: 'del-bad-role',
        evidenceId: 'ev-expired',
        requestedAt: releaseAsOf,
        requesterRole: 'analyst',
      }),
      expiredEvidence,
      policy,
      assignment,
      releaseAsOf,
    );
    expect(badRole.decision).toBe('denied');

    const approved = gate.evaluateDeletion(
      makeRequest({ requestId: 'del-ok', evidenceId: 'ev-expired', requestedAt: releaseAsOf }),
      expiredEvidence,
      policy,
      assignment,
      releaseAsOf,
    );
    expect(approved.decision).toBe('approved');
    expect(approved.eligibleForDeletion).toBe(true);
    const executed = gate.executeDeletion(approved, 'officer-1', releaseAsOf);
    expect(executed.deleted).toBe(true);
    expect(audit.forEvidence('ev-expired').some((d) => d.kind === 'deletion_executed')).toBe(true);
  });

  test('generates JSON and Markdown retention reports', () => {
    const audit = new RetentionAuditTrail();
    const ledger = new RetentionLedger(audit);
    const holds = new LegalHoldManager(audit);
    const gate = new DeletionGate(holds, audit);
    const evidence = makeEvidence();
    const assignment = ledger.freezeAssignment(evidence, txPolicy, AS_OF, 'engine');
    holds.createHold({
      holdId: 'hold-1',
      reason: 'Review',
      createdAt: AS_OF,
      createdBy: 'counsel',
      authorization: { approver: 'gc', approvalReference: 'AUTH-1' },
      evidenceIds: [evidence.evidenceId],
      activateImmediately: true,
    });
    const evaluation = gate.evaluateDeletion(makeRequest(), evidence, txPolicy, assignment, '2040-01-01T00:00:00.000Z');
    const report: RetentionReport = {
      generatedAt: AS_OF,
      policies: [txPolicy],
      assignments: ledger.listAssignments(),
      holds: holds.listHolds(),
      activeHoldIds: ['hold-1'],
      deletionEvaluations: [evaluation],
      auditTrail: audit.list(),
      applicationOnlyDisclaimer: APPLICATION_ONLY_DISCLAIMER,
    };
    const json = formatRetentionReportAsJson(report);
    expect(JSON.parse(json).assignments).toHaveLength(1);
    const markdown = formatRetentionReportAsMarkdown(report);
    expect(markdown).toContain('## Frozen Retention Assignments');
    expect(markdown).toContain('## Legal Holds');
    expect(markdown).toContain('## Deletion Eligibility Decisions');
    expect(markdown).toContain('## Retention Audit Trail');
  });
});
