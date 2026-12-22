export interface AccountAssetHolding {
  assetType: 'native' | 'credit_alphanum4' | 'credit_alphanum12' | 'liquidity_pool_shares';
  code: string;
  issuer?: string;
  /** Canonical identity ("native", "CODE:ISSUER", or "lp:POOL_ID"). */
  canonical: string;
  balance: string;
  isAuthorized?: boolean;
  isAuthorizedToMaintainLiabilities?: boolean;
  liquidityPoolId?: string;
}

export interface PaymentRecord {
  transactionHash: string;
  createdAt: string;
  from: string;
  to: string;
  assetCanonical: string;
  amount: string;
}

export interface AccountExposureSnapshot {
  accountId: string;
  network: string;
  collectedAt: string;
  holdings: AccountAssetHolding[];
  payments: PaymentRecord[];
  /** Optional externally supplied unit prices keyed by canonical asset ID. */
  pricesUsd?: Record<string, string>;
  dataWarnings: string[];
}

export interface AssetExposureEntry {
  canonical: string;
  assetType: AccountAssetHolding['assetType'];
  code: string;
  issuer?: string;
  quantity: string;
  estimatedUsdValue: string | null;
  portfolioSharePct: number | null;
  authorizationRestricted: boolean;
}

export interface IssuerExposureEntry {
  issuer: string;
  assetCanonicals: string[];
  assetCount: number;
  issuedHoldingCountSharePct: number;
  estimatedUsdValue: string | null;
  estimatedValueSharePct: number | null;
}

export interface CounterpartyExposureEntry {
  counterparty: string;
  transactionCount: number;
  transactionCountSharePct: number;
  volumeByAsset: Record<string, string>;
  volumeShareByAssetPct: Record<string, number>;
}

export interface ConcentrationThresholds {
  singleAssetShareWarningPct: number;
  singleIssuerShareWarningPct: number;
  singleCounterpartyTxShareWarningPct: number;
}

export interface ConcentrationMetrics {
  largestAssetSharePct: number | null;
  topThreeAssetSharePct: number | null;
  topThreeIssuerCountSharePct: number;
  topThreeCounterpartyTxSharePct: number;
  valuationAvailable: boolean;
  explanation: string[];
}

export interface ConcentrationReport {
  accountId: string;
  network: string;
  collectedAt: string;
  generatedAt: string;
  assets: AssetExposureEntry[];
  issuers: IssuerExposureEntry[];
  counterparties: CounterpartyExposureEntry[];
  metrics: ConcentrationMetrics;
  warnings: string[];
  disclaimer: string;
}
