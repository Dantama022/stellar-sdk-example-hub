import { validateStellarReferences } from '../../examples/compliance/stellar-reference-validator';

describe('ISSUE-542 stellar reference validator', () => {
  test('flags invalid tx hash and account key (syntactic only)', () => {
    const issues = validateStellarReferences({
      decisions: [{
        decisionId: 'dec-1', outcome: 'approved', state: 'closed', timestamp: '2026-01-01T00:00:00Z',
        transactionRef: { network: 'testnet', transactionHash: 'not-a-hash', account: 'BADKEY' },
        accountRefs: ['BADKEY'],
      }],
      events: [],
    });
    expect(issues.some((i) => i.ruleId === 'STELLAR_TX_HASH_FORMAT')).toBe(true);
    expect(issues.some((i) => i.ruleId === 'STELLAR_ACCOUNT_FORMAT')).toBe(true);
    expect(issues.every((i) => i.description.toLowerCase().includes('syntactic') || !i.description.toLowerCase().includes('on-chain'))).toBe(true);
  });

  test('detects network mismatch', () => {
    const issues = validateStellarReferences({
      decisions: [{
        decisionId: 'dec-1', outcome: 'approved', state: 'closed', timestamp: '2026-01-01T00:00:00Z', network: 'public',
        transactionRef: { network: 'testnet', transactionHash: 'b'.repeat(64) },
      }],
      events: [],
    });
    expect(issues.some((i) => i.ruleId === 'STELLAR_NETWORK_MISMATCH')).toBe(true);
  });
});
