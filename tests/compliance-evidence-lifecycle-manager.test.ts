import {
  EvidenceLifecycleManager,
} from '../examples/compliance-evidence-lifecycle/evidence-lifecycle-manager';
import {
  EvidenceLifecycleRecord,
  RetentionPolicy,
} from '../examples/compliance-evidence-lifecycle/types';

const policy: RetentionPolicy = {
  policyId: 'POLICY-1',
  version: '1.0.0',
  category: 'transaction',
  retentionDays: 10,
  archiveAfterDays: 3,
  priority: 1,
};

function makeRecord(evidenceId: string): EvidenceLifecycleRecord {
  return {
    evidenceId,
    category: policy.category,
    classification: 'restricted',
    createdAt: '2025-01-01T00:00:00.000Z',
    retentionPolicyId: policy.policyId,
    retentionPolicyVersion: policy.version,
    retentionStartAt: '2025-01-01T00:00:00.000Z',
    retentionExpiresAt: '2025-01-11T00:00:00.000Z',
    state: 'ACTIVE',
    archived: false,
    legalHoldActive: false,
    unresolvedInvestigation: false,
    transitionHistory: [],
  };
}

describe('EvidenceLifecycleManager', () => {
  test('archives and restores integrity-verified evidence with role-gated retrieval', () => {
    const manager = new EvidenceLifecycleManager([policy]);
    manager.register({ record: makeRecord('E-1'), payload: 'sensitive transaction evidence' });
    const now = '2025-01-05T00:00:00.000Z';

    expect(manager.evaluateArchivalEligibility(now)).toEqual(['E-1']);
    expect(manager.archiveEvidence('E-1', 'admin-1', 'admin', 'cold-store', now).ok).toBe(true);
    expect(manager.verifyIntegrity('E-1', 'auditor-1', now).ok).toBe(true);
    expect(manager.retrieveEvidence('E-1', 'viewer-1', 'viewer', now).ok).toBe(false);
    expect(
      manager.retrieveEvidence('E-1', 'auditor-1', 'compliance_officer', now)
    ).toMatchObject({ ok: true, payload: 'sensitive transaction evidence' });
    expect(manager.restoreEvidence('E-1', 'admin-1', 'admin', now).ok).toBe(true);
    expect(manager.get('E-1')).toMatchObject({ state: 'ACTIVE', archived: false });
  });

  test('holds block disposal until an authorized release and retain an audit trail', () => {
    const manager = new EvidenceLifecycleManager([policy]);
    manager.register({ record: makeRecord('E-2'), payload: 'evidence under hold' });
    const expiredAt = '2025-01-12T00:00:00.000Z';
    expect(manager.evaluateArchivalEligibility(expiredAt)).toEqual([]);
    manager.monitorRetention(expiredAt);

    expect(
      manager.placeLegalHold(
        'E-2',
        'H-1',
        'Regulatory request',
        'counsel-1',
        'compliance_officer',
        expiredAt
      ).ok
    ).toBe(true);
    expect(manager.disposeEvidence('E-2', 'admin-1', 'admin', expiredAt).ok).toBe(false);
    expect(manager.releaseLegalHold('H-1', 'counsel-1', 'admin', expiredAt).ok).toBe(true);
    expect(manager.disposeEvidence('E-2', 'admin-1', 'admin', expiredAt).ok).toBe(true);
    expect(manager.get('E-2')?.state).toBe('DISPOSED');
    expect(
      manager
        .getAuditEvents()
        .some((event) => event.action === 'DISPOSE_EVIDENCE' && !event.allowed)
    ).toBe(true);
  });

  test('releasing a hold after restoring archived evidence keeps state aligned with hot storage', () => {
    const manager = new EvidenceLifecycleManager([policy]);
    manager.register({ record: makeRecord('E-3'), payload: 'held archived evidence' });
    const archiveAt = '2025-01-05T00:00:00.000Z';
    const holdAt = '2025-01-06T00:00:00.000Z';
    const restoreAt = '2025-01-07T00:00:00.000Z';
    const releaseAt = '2025-01-08T00:00:00.000Z';

    expect(manager.evaluateArchivalEligibility(archiveAt)).toEqual(['E-3']);
    expect(
      manager.archiveEvidence('E-3', 'admin-1', 'admin', 'cold-store', archiveAt).ok
    ).toBe(true);
    expect(
      manager.placeLegalHold(
        'E-3',
        'H-3',
        'Regulatory request',
        'counsel-1',
        'compliance_officer',
        holdAt
      ).ok
    ).toBe(true);
    expect(manager.restoreEvidence('E-3', 'admin-1', 'admin', restoreAt).ok).toBe(true);
    expect(manager.releaseLegalHold('H-3', 'counsel-1', 'admin', releaseAt).ok).toBe(true);

    expect(manager.get('E-3')).toMatchObject({ state: 'ACTIVE', archived: false });
    expect(
      manager.retrieveEvidence('E-3', 'compliance-1', 'compliance_officer', releaseAt)
    ).toMatchObject({ ok: true, payload: 'held archived evidence' });
  });
});
