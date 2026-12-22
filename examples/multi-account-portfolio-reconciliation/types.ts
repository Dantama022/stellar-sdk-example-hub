export interface AccountConfig {
  accountId: string;
  label?: string;
  category?: string;
}

export interface ObservedHolding {
  accountId: string;
  assetCanonical: string;
  balance: string;
  retrievedAt: string;
}

export interface AccountCollectionEntry {
  accountId: string;
  status: 'ok' | 'error';
  holdings: ObservedHolding[];
  retrievedAt: string;
  errorMessage?: string;
}

export interface ExpectedBalanceRecord {
  accountId: string;
  assetCanonical: string;
  expectedAmount: string;
  snapshotTimestamp: string;
  referenceId?: string;
}

export type ReconciliationItemStatus =
  | 'match'
  | 'within_tolerance'
  | 'mismatch'
  | 'missing_holding'
  | 'unexpected_holding'
  | 'account_unavailable';

export interface ReconciliationItem {
  accountId: string;
  assetCanonical: string;
  expectedAmount: string | null;
  observedAmount: string | null;
  difference: string | null;
  status: ReconciliationItemStatus;
  explanation: string;
}

export interface PortfolioAssetSummary {
  assetCanonical: string;
  totalObservedAmount: string;
  accountCount: number;
  distribution: Array<{ accountId: string; balance: string }>;
}

export interface SnapshotDiffEntry {
  accountId: string;
  assetCanonical: string;
  beforeAmount: string | null;
  afterAmount: string | null;
  delta: string;
  changeType: 'added' | 'removed' | 'changed';
}

export interface SnapshotComparisonResult {
  fromTimestamp: string;
  toTimestamp: string;
  entries: SnapshotDiffEntry[];
}

export interface ReconciliationReport {
  network: string;
  generatedAt: string;
  accountsConfigured: number;
  accountsSucceeded: number;
  accountsFailed: number;
  items: ReconciliationItem[];
  portfolioSummary: PortfolioAssetSummary[];
  warnings: string[];
  snapshotComparison?: SnapshotComparisonResult;
  disclaimer: string;
}
