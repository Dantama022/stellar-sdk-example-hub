import { findOutcomeInconsistencies } from '../../examples/compliance/outcome-consistency-check';
import { sampleAuditDataset } from '../../examples/compliance/fixtures/audit-correlation.fixture';

describe('ISSUE-541 outcome consistency', () => {
  test('flags conflicting approvals and shared-transaction different outcomes', () => {
    const res = findOutcomeInconsistencies(sampleAuditDataset);
    expect(res.some((r) => r.type === 'similar_transaction_different_outcome')).toBe(true);
  });

  test('handles incomplete records without throwing', () => {
    const res = findOutcomeInconsistencies({ decisions: [{ decisionId: 'x', outcome: 'approved', timestamp: '2026-01-01T00:00:00Z', accounts: [], assets: [], evidence: [], reviewers: [], approvals: [] }], events: [] });
    expect(res).toEqual([]);
  });
});
