import {
  createInvestigation,
  transitionInvestigationStatus,
  verifyAndCloseInvestigation,
  RootCauseAnalysisError,
} from '../../examples/compliance/root-cause-analysis';
import { createCorrectiveAction } from '../../examples/compliance/corrective-action-planning';
import { groupFindingsByCategoryAndSeverity } from '../../examples/compliance/finding-correlation';
import { QAFindingRecord } from '../../examples/compliance/types';

describe('ISSUE-528 Root Cause Analysis & Corrective Action Planning', () => {
  test('creates investigation with valid config and category', () => {
    const inv = createInvestigation({
      investigationId: 'inv-001',
      rootCauseCategory: 'policy_ambiguity',
      investigationOwner: 'alice',
    });
    expect(inv.investigationId).toBe('inv-001');
    expect(inv.rootCauseCategory).toBe('policy_ambiguity');
  });

  test('rejects unsupported root cause category', () => {
    expect(() =>
      createInvestigation({
        investigationId: 'inv-002',
        rootCauseCategory: 'unknown_bogus_category' as any,
        investigationOwner: 'alice',
      }),
    ).toThrow(RootCauseAnalysisError);
  });

  test('enforces owner requirement', () => {
    expect(() =>
      createInvestigation({
        investigationId: 'inv-003',
        investigationOwner: '   ',
      }),
    ).toThrow(RootCauseAnalysisError);
  });

  test('correlates historical findings', () => {
    const findings: QAFindingRecord[] = [
      {
        findingId: 'f-1',
        samplingRunRef: 'run-1',
        evidenceCategory: 'transaction_record',
        severity: 'high',
        category: 'missing_hash',
        observedAt: '2026-01-01T00:00:00.000Z',
        description: 'test',
      },
    ];
    const grouped = groupFindingsByCategoryAndSeverity(findings);
    expect(grouped.get('transaction_record:high')?.length).toBe(1);
  });

  test('supports multiple corrective actions for one root cause', () => {
    const action1 = createCorrectiveAction({
      actionId: 'cap-1',
      linkedInvestigationId: 'inv-001',
      owner: 'bob',
      expectedOutcome: 'Fix 1',
    });
    const action2 = createCorrectiveAction({
      actionId: 'cap-2',
      linkedInvestigationId: 'inv-001',
      owner: 'charlie',
      expectedOutcome: 'Fix 2',
    });
    expect(action1.linkedInvestigationId).toBe('inv-001');
    expect(action2.linkedInvestigationId).toBe('inv-001');
  });

  test('independent verification requires different verifier than owner and evidence for closure', () => {
    const inv = createInvestigation({
      investigationId: 'inv-004',
      investigationOwner: 'alice',
      supportingEvidenceRefs: ['ev-1'],
    });
    const reviewed = transitionInvestigationStatus(inv, 'reviewed', 'alice');
    expect(() => verifyAndCloseInvestigation(reviewed, 'alice', true)).toThrow(
      RootCauseAnalysisError,
    );

    const closed = verifyAndCloseInvestigation(reviewed, 'bob', true);
    expect(closed.status).toBe('closed');
    expect(closed.verificationStatus).toBe('verified');

    const reopened = transitionInvestigationStatus(closed, 'reopened', 'carol', 'Reopening test');
    expect(reopened.status).toBe('reopened');
    expect(reopened.reopenHistory?.length).toBe(1);
  });
});
