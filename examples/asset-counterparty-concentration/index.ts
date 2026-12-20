import { Keypair } from '@stellar/stellar-sdk';
import { analyzeAssetExposure } from './asset-analyzer';
import { computeConcentrationMetrics } from './concentration-metrics';
import { analyzeCounterpartyConcentration } from './counterparty-analyzer';
import { buildExposureSnapshot } from './exposure-collector';
import { analyzeIssuerConcentration } from './issuer-analyzer';
import {
  CONCENTRATION_DISCLAIMER,
  formatConcentrationReportAsConsole,
} from './report-generator';
import { ConcentrationReport } from './types';

export * from './types';
export * from './exposure-collector';
export * from './asset-analyzer';
export * from './issuer-analyzer';
export * from './counterparty-analyzer';
export * from './concentration-metrics';
export * from './report-generator';

export function runDemo(): void {
  const account = Keypair.random().publicKey();
  const issuerA = Keypair.random().publicKey();
  const issuerB = Keypair.random().publicKey();
  const peer = Keypair.random().publicKey();

  const snapshot = buildExposureSnapshot({
    accountId: account,
    network: 'testnet',
    holdings: [
      { assetType: 'native', code: 'XLM', canonical: 'native', balance: '500.0000000' },
      {
        assetType: 'credit_alphanum4',
        code: 'USDC',
        issuer: issuerA,
        canonical: `USDC:${issuerA}`,
        balance: '1000.0000000',
        isAuthorized: true,
      },
      {
        assetType: 'credit_alphanum4',
        code: 'USDC',
        issuer: issuerB,
        canonical: `USDC:${issuerB}`,
        balance: '200.0000000',
        isAuthorized: true,
      },
    ],
    payments: [
      {
        transactionHash: 'tx1',
        createdAt: '2026-01-01T00:00:00.000Z',
        from: account,
        to: peer,
        assetCanonical: 'native',
        amount: '50.0000000',
      },
    ],
  });

  const { entries: assets, valuationComplete } = analyzeAssetExposure(
    snapshot.holdings,
    snapshot.pricesUsd,
  );
  const issuers = analyzeIssuerConcentration(assets);
  const counterparties = analyzeCounterpartyConcentration(snapshot.accountId, snapshot.payments);
  const { metrics, warnings } = computeConcentrationMetrics(
    assets,
    issuers,
    counterparties,
    valuationComplete,
  );

  const report: ConcentrationReport = {
    accountId: snapshot.accountId,
    network: snapshot.network,
    collectedAt: snapshot.collectedAt,
    generatedAt: new Date().toISOString(),
    assets,
    issuers,
    counterparties,
    metrics,
    warnings: [...snapshot.dataWarnings, ...warnings],
    disclaimer: CONCENTRATION_DISCLAIMER,
  };

  console.log(formatConcentrationReportAsConsole(report));
}

if (require.main === module) {
  runDemo();
}
