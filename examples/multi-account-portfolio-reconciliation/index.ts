import { Keypair } from '@stellar/stellar-sdk';
import { collectAccounts, validateAccountConfigs } from './account-collector';
import { reconcileBalances } from './balance-reconciler';
import { loadExpectedBalances } from './expected-balance-loader';
import { buildPortfolioSummary } from './portfolio-analyzer';
import {
  formatReconciliationReportAsConsole,
  RECONCILIATION_DISCLAIMER,
} from './report-generator';
import { ReconciliationReport } from './types';

export * from './types';
export * from './account-collector';
export * from './expected-balance-loader';
export * from './balance-reconciler';
export * from './portfolio-analyzer';
export * from './snapshot-comparator';
export * from './report-generator';

export async function runDemo(): Promise<void> {
  const acc1 = Keypair.random().publicKey();
  const acc2 = Keypair.random().publicKey();
  const { valid } = validateAccountConfigs([
    { accountId: acc1, label: 'Treasury' },
    { accountId: acc2, label: 'Operations' },
  ]);

  const now = new Date().toISOString();
  const collections = await collectAccounts(valid, async (accountId) => [
    {
      accountId,
      assetCanonical: 'native',
      balance: accountId === acc1 ? '500.0000000' : '120.5000000',
      retrievedAt: now,
    },
  ]);

  const expected = loadExpectedBalances([
    { accountId: acc1, assetCanonical: 'native', expectedAmount: '500.0000000', snapshotTimestamp: now },
    { accountId: acc2, assetCanonical: 'native', expectedAmount: '125.0000000', snapshotTimestamp: now },
  ]);

  const { items, warnings } = reconcileBalances(collections, expected, { toleranceAmount: '0.01' });
  const portfolioSummary = buildPortfolioSummary(collections);

  const report: ReconciliationReport = {
    network: 'testnet',
    generatedAt: now,
    accountsConfigured: valid.length,
    accountsSucceeded: collections.filter((c) => c.status === 'ok').length,
    accountsFailed: collections.filter((c) => c.status === 'error').length,
    items,
    portfolioSummary,
    warnings,
    disclaimer: RECONCILIATION_DISCLAIMER,
  };

  console.log(formatReconciliationReportAsConsole(report));
}

if (require.main === module) {
  runDemo().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
