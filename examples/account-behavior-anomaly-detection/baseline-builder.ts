import { extractBehaviorFeatures } from './feature-extractor';
import { BehaviorBaseline, HistoricalTransaction } from './types';

export function buildBehaviorBaseline(
  accountId: string,
  baselineTransactions: HistoricalTransaction[],
  options: { windowLabel?: string; minRequiredSamples?: number } = {},
): BehaviorBaseline {
  const minRequiredSamples = options.minRequiredSamples ?? 5;
  const features = extractBehaviorFeatures(accountId, baselineTransactions);
  const warnings: string[] = [];
  const sufficientData = features.transactionCount >= minRequiredSamples;

  if (!sufficientData) {
    warnings.push(
      `Insufficient historical baseline data: observed ${features.transactionCount} transaction(s), minimum recommended is ${minRequiredSamples}.`,
    );
  }
  if (features.excludedRecords > 0) {
    warnings.push(`Excluded ${features.excludedRecords} invalid/incomplete record(s) from baseline.`);
  }

  return {
    accountId,
    windowLabel: options.windowLabel ?? 'historical-baseline',
    sampleSize: features.transactionCount,
    sufficientData,
    minRequiredSamples,
    features,
    warnings,
  };
}
