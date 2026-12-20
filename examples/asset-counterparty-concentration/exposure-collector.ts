import { AccountAssetHolding, AccountExposureSnapshot, PaymentRecord } from './types';

export function buildExposureSnapshot(input: {
  accountId: string;
  network: string;
  holdings: AccountAssetHolding[];
  payments: PaymentRecord[];
  pricesUsd?: Record<string, string>;
  collectedAt?: string;
  dataWarnings?: string[];
}): AccountExposureSnapshot {
  const warnings = [...(input.dataWarnings ?? [])];
  if (!input.pricesUsd || Object.keys(input.pricesUsd).length === 0) {
    warnings.push(
      'No market valuation source provided. Quantities of distinct assets are reported separately and are never summed as portfolio value.',
    );
  }
  return {
    accountId: input.accountId,
    network: input.network,
    collectedAt: input.collectedAt ?? new Date().toISOString(),
    holdings: input.holdings,
    payments: input.payments,
    ...(input.pricesUsd ? { pricesUsd: input.pricesUsd } : {}),
    dataWarnings: warnings,
  };
}
