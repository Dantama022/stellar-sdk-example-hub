import { Keypair } from '@stellar/stellar-sdk';
import { collectNormalizedActivity } from './activity-collector';
import { detectBehaviorAnomalies } from './anomaly-detector';
import { buildBehaviorBaseline } from './baseline-builder';
import { ANOMALY_DISCLAIMER, formatAnomalyReportAsConsole } from './report-generator';
import { AnomalyReport, HistoricalTransaction } from './types';

export * from './types';
export * from './activity-collector';
export * from './feature-extractor';
export * from './baseline-builder';
export * from './anomaly-detector';
export * from './report-generator';

export function runDemo(): void {
  const account = Keypair.random().publicKey();
  const knownPeer = Keypair.random().publicKey();
  const newPeer = Keypair.random().publicKey();

  const baselineTxs: HistoricalTransaction[] = [1, 2, 3, 4, 5].map((day) => ({
    hash: `base-${day}`,
    ledger: 1000 + day,
    createdAt: `2026-01-0${day}T12:00:00.000Z`,
    sourceAccount: account,
    operationCount: 1,
    operations: [
      {
        id: `op-base-${day}`,
        transactionHash: `base-${day}`,
        type: 'payment',
        createdAt: `2026-01-0${day}T12:00:00.000Z`,
        from: account,
        to: knownPeer,
        assetCanonical: 'native',
        amount: `${10 + day}.0000000`,
      },
    ],
  }));

  const recentTxs: HistoricalTransaction[] = [
    {
      hash: 'recent-1',
      ledger: 2001,
      createdAt: '2026-01-10T12:00:00.000Z',
      sourceAccount: account,
      operationCount: 1,
      operations: [
        {
          id: 'op-r1',
          transactionHash: 'recent-1',
          type: 'payment',
          createdAt: '2026-01-10T12:00:00.000Z',
          from: account,
          to: newPeer,
          assetCanonical: 'native',
          amount: '250.0000000',
        },
      ],
    },
  ];

  const baseCollection = collectNormalizedActivity(account, 'testnet', baselineTxs);
  const recentCollection = collectNormalizedActivity(account, 'testnet', recentTxs);
  const baseline = buildBehaviorBaseline(account, baseCollection.transactions);
  const { recentFeatures, anomalies } = detectBehaviorAnomalies(
    account,
    baseline,
    recentCollection.transactions,
  );

  const report: AnomalyReport = {
    accountId: account,
    network: 'testnet',
    generatedAt: new Date().toISOString(),
    baseline,
    recentFeatures,
    anomalies,
    dataCompletenessWarnings: [
      ...baseCollection.coverageWarnings,
      ...recentCollection.coverageWarnings,
      ...baseline.warnings,
    ],
    suggestedInvestigationSteps: [
      'Review supporting transaction hashes in Horizon.',
      'Confirm whether new counterparties match expected business activity.',
    ],
    disclaimer: ANOMALY_DISCLAIMER,
  };

  console.log(formatAnomalyReportAsConsole(report));
}

if (require.main === module) {
  runDemo();
}
