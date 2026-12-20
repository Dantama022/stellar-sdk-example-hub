import { Keypair } from '@stellar/stellar-sdk';
import {
  buildPortfolioSummary,
  compareBalanceSnapshots,
  loadExpectedBalances,
  reconcileBalances,
} from '../index';

describe('multi-account-portfolio-reconciliation', () => {
  const a1 = Keypair.random().publicKey();
  const a2 = Keypair.random().publicKey();
  const now = new Date('2026-01-10T00:00:00.000Z');

  it('distinguishes unavailable accounts from zero balances and handles tolerance', () => {
    const expected = loadExpectedBalances([
      { accountId: a1, assetCanonical: 'native', expectedAmount: '100.0000000', snapshotTimestamp: now.toISOString() },
      { accountId: a2, assetCanonical: 'native', expectedAmount: '50.0000000', snapshotTimestamp: now.toISOString() },
    ]);

    const { items } = reconcileBalances(
      [
        {
          accountId: a1,
          status: 'ok',
          retrievedAt: now.toISOString(),
          holdings: [
            { accountId: a1, assetCanonical: 'native', balance: '100.0050000', retrievedAt: now.toISOString() },
          ],
        },
        {
          accountId: a2,
          status: 'error',
          retrievedAt: now.toISOString(),
          holdings: [],
          errorMessage: '503 Horizon unavailable',
        },
      ],
      expected,
      { toleranceAmount: '0.01', now },
    );

    expect(items.find((i) => i.accountId === a1)?.status).toBe('within_tolerance');
    expect(items.find((i) => i.accountId === a2)?.status).toBe('account_unavailable');
    expect(items.find((i) => i.accountId === a2)?.observedAmount).toBeNull();

    const summary = buildPortfolioSummary([
      {
        accountId: a1,
        status: 'ok',
        retrievedAt: now.toISOString(),
        holdings: [{ accountId: a1, assetCanonical: 'native', balance: '100.0050000', retrievedAt: now.toISOString() }],
      },
    ]);
    expect(summary[0].totalObservedAmount).toBe('100.0050000');
  });

  it('compares balance snapshots for added, removed, and changed holdings', () => {
    const diff = compareBalanceSnapshots(
      '2026-01-01T00:00:00.000Z',
      [
        { accountId: a1, assetCanonical: 'native', balance: '10.0000000', retrievedAt: '2026-01-01T00:00:00.000Z' },
        { accountId: a1, assetCanonical: `USDC:${a2}`, balance: '5.0000000', retrievedAt: '2026-01-01T00:00:00.000Z' },
      ],
      '2026-01-02T00:00:00.000Z',
      [
        { accountId: a1, assetCanonical: 'native', balance: '15.0000000', retrievedAt: '2026-01-02T00:00:00.000Z' },
        { accountId: a2, assetCanonical: 'native', balance: '2.0000000', retrievedAt: '2026-01-02T00:00:00.000Z' },
      ],
    );

    expect(diff.entries.map((e) => e.changeType).sort()).toEqual(['added', 'changed', 'removed']);
  });
});
