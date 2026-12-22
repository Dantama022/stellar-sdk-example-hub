import { extractBehaviorFeatures } from './feature-extractor';
import {
  AnomalyConfidence,
  AnomalyFinding,
  AnomalyThresholds,
  BehaviorBaseline,
  BehaviorFeatures,
  HistoricalTransaction,
} from './types';

export const DEFAULT_ANOMALY_THRESHOLDS: AnomalyThresholds = {
  minBaselineSamples: 5,
  frequencyMultiplierMedium: 2.0,
  frequencyMultiplierHigh: 3.5,
  amountZScoreMedium: 2.5,
  amountZScoreHigh: 4.0,
  configChangeDeltaMedium: 2,
};

function computeConfidence(baseline: BehaviorBaseline): AnomalyConfidence {
  if (!baseline.sufficientData) {
    return 'low';
  }
  if (baseline.sampleSize >= 20) {
    return 'high';
  }
  return 'medium';
}

export function detectBehaviorAnomalies(
  accountId: string,
  baseline: BehaviorBaseline,
  recentTransactions: HistoricalTransaction[],
  thresholds: Partial<AnomalyThresholds> = {},
): { recentFeatures: BehaviorFeatures; anomalies: AnomalyFinding[] } {
  const cfg: AnomalyThresholds = { ...DEFAULT_ANOMALY_THRESHOLDS, ...thresholds };
  const recentFeatures = extractBehaviorFeatures(accountId, recentTransactions);
  const anomalies: AnomalyFinding[] = [];
  const confidence = computeConfidence(baseline);

  // 1. Transaction frequency spike
  const baseFreq = baseline.features.transactionsPerDay;
  if (baseFreq > 0 && recentFeatures.transactionsPerDay >= baseFreq * cfg.frequencyMultiplierMedium) {
    const ratio = recentFeatures.transactionsPerDay / baseFreq;
    anomalies.push({
      ruleId: 'frequency_spike',
      title: 'Unusual transaction frequency',
      severity: ratio >= cfg.frequencyMultiplierHigh ? 'high' : 'medium',
      confidence,
      observedValue: `${recentFeatures.transactionsPerDay} tx/day`,
      baselineComparison: `${baseFreq} tx/day (${ratio.toFixed(2)}x baseline)`,
      explanation: `Recent transaction rate is ${ratio.toFixed(2)}x the historical baseline.`,
      supportingTransactionHashes: recentTransactions.map((t) => t.hash).slice(0, 10),
    });
  }

  // 2. Per-asset amount deviations (no cross-asset comparison)
  for (const tx of recentTransactions) {
    for (const op of tx.operations) {
      if (!op.assetCanonical || op.amount === undefined) {
        continue;
      }
      const assetBase = baseline.features.assetStats[op.assetCanonical];
      const amount = Number(op.amount);
      if (!assetBase || !Number.isFinite(amount)) {
        continue;
      }
      const mean = Number(assetBase.meanAmount);
      const stdDev = Number(assetBase.stdDevAmount);
      if (stdDev > 0) {
        const zScore = Math.abs(amount - mean) / stdDev;
        if (zScore >= cfg.amountZScoreMedium) {
          anomalies.push({
            ruleId: 'amount_outlier',
            title: `Unusual ${op.assetCanonical} amount`,
            severity: zScore >= cfg.amountZScoreHigh ? 'high' : 'medium',
            confidence,
            observedValue: `${amount.toFixed(7)} ${op.assetCanonical}`,
            baselineComparison: `mean ${assetBase.meanAmount}, stdDev ${assetBase.stdDevAmount} (z=${zScore.toFixed(2)})`,
            explanation: `Observed ${op.assetCanonical} transfer deviates by ${zScore.toFixed(2)} standard deviations from the account baseline.`,
            supportingTransactionHashes: [tx.hash],
          });
        }
      } else if (amount > Number(assetBase.maxAmount) * 2 && Number(assetBase.maxAmount) > 0) {
        anomalies.push({
          ruleId: 'amount_above_max',
          title: `Large ${op.assetCanonical} transfer`,
          severity: 'medium',
          confidence,
          observedValue: `${amount.toFixed(7)} ${op.assetCanonical}`,
          baselineComparison: `baseline max ${assetBase.maxAmount} ${op.assetCanonical}`,
          explanation: `Observed amount is more than 2x the historical maximum for ${op.assetCanonical}.`,
          supportingTransactionHashes: [tx.hash],
        });
      }
    }
  }

  // 3. New counterparties
  for (const [counterparty, count] of Object.entries(recentFeatures.counterpartyCounts)) {
    if (!baseline.features.counterpartyCounts[counterparty]) {
      const hashes = recentTransactions
        .filter((tx) => tx.operations.some((op) => op.from === counterparty || op.to === counterparty))
        .map((tx) => tx.hash);
      anomalies.push({
        ruleId: 'new_counterparty',
        title: 'New counterparty observed',
        severity: 'low',
        confidence,
        observedValue: `${counterparty} (${count} op(s))`,
        baselineComparison: '0 occurrences in baseline window',
        explanation:
          'Account interacted with a counterparty not seen in the baseline window. New counterparties are not inherently malicious.',
        supportingTransactionHashes: hashes,
      });
    }
  }

  // 4. Elevated account configuration activity
  const configDelta = recentFeatures.configChangeCount - baseline.features.configChangeCount;
  if (configDelta >= cfg.configChangeDeltaMedium) {
    const hashes = recentTransactions
      .filter((tx) =>
        tx.operations.some((op) =>
          ['setOptions', 'manageData', 'accountMerge', 'changeTrust'].includes(op.type),
        ),
      )
      .map((tx) => tx.hash);
    anomalies.push({
      ruleId: 'config_change_spike',
      title: 'Elevated account configuration changes',
      severity: 'medium',
      confidence,
      observedValue: `${recentFeatures.configChangeCount} change op(s)`,
      baselineComparison: `${baseline.features.configChangeCount} in baseline`,
      explanation: 'Recent activity contains notably more account configuration operations than baseline.',
      supportingTransactionHashes: hashes,
    });
  }

  return { recentFeatures, anomalies };
}
