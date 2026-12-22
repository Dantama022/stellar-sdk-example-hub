import {
  AssetExposureEntry,
  ConcentrationMetrics,
  ConcentrationThresholds,
  CounterpartyExposureEntry,
  IssuerExposureEntry,
} from './types';

export const DEFAULT_CONCENTRATION_THRESHOLDS: ConcentrationThresholds = {
  singleAssetShareWarningPct: 50,
  singleIssuerShareWarningPct: 50,
  singleCounterpartyTxShareWarningPct: 40,
};

function sumTopN(values: number[], n: number): number {
  return Number(
    values
      .slice()
      .sort((a, b) => b - a)
      .slice(0, n)
      .reduce((acc, v) => acc + v, 0)
      .toFixed(2),
  );
}

export function computeConcentrationMetrics(
  assets: AssetExposureEntry[],
  issuers: IssuerExposureEntry[],
  counterparties: CounterpartyExposureEntry[],
  valuationComplete: boolean,
  thresholds: Partial<ConcentrationThresholds> = {},
): { metrics: ConcentrationMetrics; warnings: string[] } {
  const cfg = { ...DEFAULT_CONCENTRATION_THRESHOLDS, ...thresholds };
  const warnings: string[] = [];

  const assetShares = valuationComplete
    ? assets.map((a) => a.portfolioSharePct ?? 0)
    : [];
  const largestAssetSharePct = valuationComplete && assetShares.length > 0 ? Math.max(...assetShares) : null;
  const topThreeAssetSharePct = valuationComplete ? sumTopN(assetShares, 3) : null;

  const issuerShares = issuers.map((i) => i.issuedHoldingCountSharePct);
  const topThreeIssuerCountSharePct = sumTopN(issuerShares, 3);

  const cpShares = counterparties.map((c) => c.transactionCountSharePct);
  const topThreeCounterpartyTxSharePct = sumTopN(cpShares, 3);

  if (largestAssetSharePct !== null && largestAssetSharePct >= cfg.singleAssetShareWarningPct) {
    warnings.push(
      `Single asset accounts for ${largestAssetSharePct}% of estimated portfolio value (threshold: ${cfg.singleAssetShareWarningPct}%).`,
    );
  }
  for (const issuer of issuers) {
    if (issuer.issuedHoldingCountSharePct >= cfg.singleIssuerShareWarningPct) {
      warnings.push(
        `Issuer ${issuer.issuer} accounts for ${issuer.issuedHoldingCountSharePct}% of issued asset holdings.`,
      );
    }
  }
  for (const cp of counterparties) {
    if (cp.transactionCountSharePct >= cfg.singleCounterpartyTxShareWarningPct) {
      warnings.push(
        `Counterparty ${cp.counterparty} accounts for ${cp.transactionCountSharePct}% of observed payment count.`,
      );
    }
  }

  return {
    metrics: {
      largestAssetSharePct,
      topThreeAssetSharePct,
      topThreeIssuerCountSharePct,
      topThreeCounterpartyTxSharePct,
      valuationAvailable: valuationComplete,
      explanation: [
        'Asset shares require complete unit price data for every held asset; otherwise shares are null to avoid fabricating values.',
        'Issuer concentration is grouped by exact issuer public key without conflating different issuers sharing an asset code.',
        'Counterparty transaction-count concentration is tracked separately from asset-specific volume concentration.',
      ],
    },
    warnings,
  };
}
