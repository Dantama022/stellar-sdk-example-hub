export interface HistoricalOperation {
  id: string;
  transactionHash: string;
  type: string;
  createdAt: string;
  sourceAccount?: string;
  from?: string;
  to?: string;
  assetCanonical?: string;
  amount?: string;
}

export interface HistoricalTransaction {
  hash: string;
  ledger: number;
  createdAt: string;
  sourceAccount: string;
  operationCount: number;
  operations: HistoricalOperation[];
}

export interface CollectionResult {
  accountId: string;
  network: string;
  transactions: HistoricalTransaction[];
  duplicatesRemoved: number;
  incompleteRecordsExcluded: number;
  coverageWarnings: string[];
}

export interface AssetStats {
  assetCanonical: string;
  count: number;
  inflowTotal: string;
  outflowTotal: string;
  meanAmount: string;
  stdDevAmount: string;
  minAmount: string;
  maxAmount: string;
}

export interface BehaviorFeatures {
  transactionCount: number;
  transactionsPerDay: number;
  operationTypeCounts: Record<string, number>;
  assetStats: Record<string, AssetStats>;
  counterpartyCounts: Record<string, number>;
  configChangeCount: number;
  periodStart: string | null;
  periodEnd: string | null;
  excludedRecords: number;
}

export interface BehaviorBaseline {
  accountId: string;
  windowLabel: string;
  sampleSize: number;
  sufficientData: boolean;
  minRequiredSamples: number;
  features: BehaviorFeatures;
  warnings: string[];
}

export type AnomalySeverity = 'low' | 'medium' | 'high';

export type AnomalyConfidence = 'low' | 'medium' | 'high';

export interface AnomalyFinding {
  ruleId: string;
  title: string;
  severity: AnomalySeverity;
  confidence: AnomalyConfidence;
  observedValue: string;
  baselineComparison: string;
  explanation: string;
  supportingTransactionHashes: string[];
}

export interface AnomalyThresholds {
  minBaselineSamples: number;
  frequencyMultiplierMedium: number;
  frequencyMultiplierHigh: number;
  amountZScoreMedium: number;
  amountZScoreHigh: number;
  configChangeDeltaMedium: number;
}

export interface AnomalyReport {
  accountId: string;
  network: string;
  generatedAt: string;
  baseline: BehaviorBaseline;
  recentFeatures: BehaviorFeatures;
  anomalies: AnomalyFinding[];
  dataCompletenessWarnings: string[];
  suggestedInvestigationSteps: string[];
  disclaimer: string;
}
