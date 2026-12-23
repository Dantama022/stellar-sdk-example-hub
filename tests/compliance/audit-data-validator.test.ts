import { validateAuditDataset } from '../../examples/compliance/audit-data-validator';

const base = {
  decisions: [
    {
      decisionId: 'dec-1',
      outcome: 'approved',
      state: 'closed',
      timestamp: '2026-01-01T00:00:00Z',
      transactionRef: { network: 'testnet', transactionHash: 'a'.repeat(64), account: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' },
      accountRefs: ['GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'],
      assetRefs: ['XLM'],
      evidenceRefs: ['ev-1'],
      policyRef: { policyId: 'p1', policyVersion: '1.0.0' },
      reviewerIds: ['rev-1'],
      approvalIds: ['ap-1'],
    },
  ],
  events: [
    { eventId: 'evt-1', decisionId: 'dec-1', eventType: 'decision_created', previousState: null, resultingState: 'created', timestamp: '2026-01-01T00:00:00Z' },
    { eventId: 'evt-2', decisionId: 'dec-1', eventType: 'closure', previousState: 'created', resultingState: 'closed', timestamp: '2026-01-01T01:00:00Z' },
  ],
  evidence: [{ evidenceId: 'ev-1' }],
  policies: [{ policyId: 'p1', policyVersion: '1.0.0' }],
  reviewers: [{ reviewerId: 'rev-1' }],
  approvals: [{ approvalId: 'ap-1', decisionId: 'dec-1', reviewerId: 'rev-1', decision: 'approved', timestamp: '2026-01-01T00:30:00Z' }],
  appeals: [],
};

describe('ISSUE-542 audit data validator', () => {
  test('valid dataset produces no errors', () => {
    const report = validateAuditDataset(base, { now: '2026-02-01T00:00:00Z' });
    expect(report.ok).toBe(true);
    expect(report.findingsBySeverity.error).toBe(0);
    expect(report.generatedAt).toBe('2026-02-01T00:00:00Z');
  });

  test('detects missing required fields and duplicate ids', () => {
    const report = validateAuditDataset({
      ...base,
      decisions: [{ ...base.decisions[0] }, { ...base.decisions[0], timestamp: '' }],
      events: [{ ...base.events[0], eventId: '', timestamp: 'bad' }],
    });
    expect(report.findings.some((f) => f.ruleId === 'STRUCT_DUPLICATE_ID')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'STRUCT_REQUIRED_FIELD')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'STRUCT_TIMESTAMP_FORMAT')).toBe(true);
  });

  test('detects dangling references and lifecycle inconsistency', () => {
    const report = validateAuditDataset({
      ...base,
      decisions: [{ ...base.decisions[0], evidenceRefs: ['missing'], policyRef: { policyId: 'p1', policyVersion: '9.9.9' }, state: 'approved' }],
      approvals: [{ approvalId: 'ap-1', decisionId: 'dec-x', reviewerId: 'ghost', decision: 'approved', timestamp: '2026-01-01T00:30:00Z' }],
      appeals: [{ appealId: 'appeal-1', decisionId: 'dec-x', status: 'open', timestamp: '2026-01-01T00:30:00Z' }],
    });
    expect(report.referentialIntegrityFailures).toBeGreaterThan(0);
    expect(report.findings.some((f) => f.ruleId === 'REF_DANGLING_EVIDENCE')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'REF_DANGLING_POLICY')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'REF_APPROVAL_DECISION')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'LIFE_STATE_DISAGREEMENT')).toBe(true);
  });

  test('strict vs warning-only mode', () => {
    const bad = { ...base, decisions: [{ ...base.decisions[0], evidenceRefs: ['missing'] }] };
    const strict = validateAuditDataset(bad, { mode: 'strict' });
    const warning = validateAuditDataset(bad, { mode: 'warning' });
    expect(strict.findingsBySeverity.error).toBeGreaterThan(0);
    expect(warning.findingsBySeverity.error).toBe(0);
    expect(warning.findingsBySeverity.warning).toBeGreaterThan(0);
  });
});
