import { detectDuplicatesAndConflicts } from '../../examples/compliance/duplicate-conflict-detector';

describe('ISSUE-542 duplicate/conflict detector', () => {
  test('detects duplicate evidence records and conflicting tx metadata', () => {
    const issues = detectDuplicatesAndConflicts({
      decisions: [
        { decisionId: 'dec-1', outcome: 'approved', state: 'closed', timestamp: '2026-01-01T00:00:00Z', transactionRef: { network: 'testnet', transactionHash: 'c'.repeat(64), account: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' } },
        { decisionId: 'dec-2', outcome: 'approved', state: 'closed', timestamp: '2026-01-01T00:00:00Z', transactionRef: { network: 'public', transactionHash: 'c'.repeat(64), account: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' } },
      ],
      events: [],
      evidence: [{ evidenceId: 'ev-1' }, { evidenceId: 'ev-1' }],
    });
    expect(issues.some((i) => i.ruleId === 'DUP_EVIDENCE_RECORD')).toBe(true);
    expect(issues.some((i) => i.ruleId === 'CONFLICT_TX_NETWORK')).toBe(true);
  });
});
