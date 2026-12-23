import { validateReferentialIntegrity } from '../../examples/compliance/referential-integrity';

describe('ISSUE-542 referential integrity', () => {
  test('flags unknown event decision and dangling approval reviewer', () => {
    const issues = validateReferentialIntegrity({
      decisions: [{ decisionId: 'dec-1', outcome: 'approved', state: 'closed', timestamp: '2026-01-01T00:00:00Z' }],
      events: [{ eventId: 'evt-1', decisionId: 'dec-x', eventType: 'closure', previousState: null, resultingState: 'closed', timestamp: '2026-01-01T00:00:00Z' }],
      reviewers: [{ reviewerId: 'rev-1' }],
      approvals: [{ approvalId: 'ap-1', decisionId: 'dec-1', reviewerId: 'ghost', decision: 'approved', timestamp: '2026-01-01T00:00:00Z' }],
      appeals: [],
      evidence: [],
      policies: [],
    });
    expect(issues.some((i) => i.ruleId === 'REF_EVENT_DECISION')).toBe(true);
    expect(issues.some((i) => i.ruleId === 'REF_APPROVAL_REVIEWER')).toBe(true);
  });
});
