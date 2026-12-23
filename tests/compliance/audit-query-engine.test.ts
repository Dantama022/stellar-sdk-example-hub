import { queryAuditDataset } from '../../examples/compliance/audit-query-engine';
import { sampleAuditDataset } from '../../examples/compliance/fixtures/audit-correlation.fixture';

describe('ISSUE-541 audit query engine', () => {
  test('filters by decisionId (AND default)', () => {
    const res = queryAuditDataset(sampleAuditDataset, { filters: { decisionId: 'dec-1' } });
    expect(res.matchedDecisionIds).toEqual(['dec-1']);
    expect(res.operator).toBe('AND');
  });

  test('filters by transaction hash', () => {
    const res = queryAuditDataset(sampleAuditDataset, { filters: { transactionHash: 'hash_a' } });
    expect(res.matchedDecisionIds).toEqual(['dec-1', 'dec-2']);
  });

  test('filters by account, asset, evidence, policy, reviewer, eventType, state, time range', () => {
    expect(queryAuditDataset(sampleAuditDataset, { filters: { accountPublicKey: 'GABC' } }).matchedDecisionIds).toEqual(['dec-1','dec-2']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { assetIdentifier: 'USDC:GISSUER' } }).matchedDecisionIds).toEqual(['dec-1','dec-2']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { evidenceReference: 'ev-2' } }).matchedDecisionIds).toEqual(['dec-3']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { policyVersion: '1.0.0' } }).matchedDecisionIds).toEqual(['dec-1','dec-2']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { reviewerId: 'rev-2' } }).matchedDecisionIds).toEqual(['dec-3']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { eventType: 'created' } }).matchedDecisionIds).toEqual(['dec-1','dec-2','dec-3']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { decisionState: 'closed' } }).matchedDecisionIds).toEqual(['dec-1','dec-2','dec-3']);
    expect(queryAuditDataset(sampleAuditDataset, { filters: { fromTimestamp: '2026-02-01T00:00:00Z', toTimestamp: '2026-02-28T00:00:00Z' } }).matchedDecisionIds).toEqual(['dec-3']);
  });

  test('combined filters use documented AND/OR semantics', () => {
    const andRes = queryAuditDataset(sampleAuditDataset, { filters: { accountPublicKey: 'GABC', reviewerId: 'rev-2' }, operator: 'AND' });
    expect(andRes.matchedDecisionIds).toEqual([]);
    const orRes = queryAuditDataset(sampleAuditDataset, { filters: { accountPublicKey: 'GABC', reviewerId: 'rev-2' }, operator: 'OR' });
    expect(orRes.matchedDecisionIds).toEqual(['dec-1','dec-2','dec-3']);
  });
});
