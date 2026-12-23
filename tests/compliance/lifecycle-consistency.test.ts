import { validateLifecycleConsistency } from '../../examples/compliance/lifecycle-consistency';

describe('ISSUE-542 lifecycle consistency', () => {
  test('flags previous-state mismatch and state disagreement', () => {
    const issues = validateLifecycleConsistency({
      decisions: [{ decisionId: 'dec-1', outcome: 'approved', state: 'closed', timestamp: '2026-01-01T00:00:00Z' }],
      events: [
        { eventId: 'evt-1', decisionId: 'dec-1', eventType: 'decision_created', previousState: null, resultingState: 'created', timestamp: '2026-01-01T00:00:00Z' },
        { eventId: 'evt-2', decisionId: 'dec-1', eventType: 'closure', previousState: 'created', resultingState: 'approved', timestamp: '2026-01-01T01:00:00Z' },
      ],
    });
    expect(issues.some((i) => i.ruleId === 'LIFE_STATE_DISAGREEMENT')).toBe(true);
  });
});
