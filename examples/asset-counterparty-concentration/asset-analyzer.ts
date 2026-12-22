import { AccountAssetHolding, AssetExposureEntry } from './types';

const STROOPS = 10_000_000n;

function parseToStroops(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    return 0n;
  }
  const [whole, frac = ''] = trimmed.split('.');
  return BigInt(whole) * STROOPS + BigInt(frac.padEnd(7, '0'));
}

function formatStroops(value: bigint): string {
  const whole = value / STROOPS;
  const frac = (value % STROOPS).toString().padStart(7, '0');
  return `${whole}.${frac}`;
}

export function analyzeAssetExposure(
  holdings: AccountAssetHolding[],
  pricesUsd?: Record<string, string>,
): { entries: AssetExposureEntry[]; valuationComplete: boolean } {
  const grouped = new Map<
    string,
    { holding: AccountAssetHolding; qtyStroops: bigint; restricted: boolean }
  >();

  for (const h of holdings) {
    const existing = grouped.get(h.canonical);
    const qty = parseToStroops(h.balance);
    const restricted = h.isAuthorized === false;
    if (existing) {
      existing.qtyStroops += qty;
      existing.restricted = existing.restricted || restricted;
    } else {
      grouped.set(h.canonical, { holding: h, qtyStroops: qty, restricted });
    }
  }

  let totalUsd = 0;
  let valuationComplete = grouped.size > 0;
  const preliminary = Array.from(grouped.values()).map(({ holding, qtyStroops, restricted }) => {
    const qtyNum = Number(qtyStroops) / Number(STROOPS);
    const unitPriceRaw = pricesUsd?.[holding.canonical];
    const unitPrice = unitPriceRaw !== undefined ? Number(unitPriceRaw) : NaN;
    const hasPrice = Number.isFinite(unitPrice) && unitPrice >= 0;
    if (!hasPrice) {
      valuationComplete = false;
    }
    const usdValue = hasPrice ? qtyNum * unitPrice : null;
    if (usdValue !== null) {
      totalUsd += usdValue;
    }

    return {
      canonical: holding.canonical,
      assetType: holding.assetType,
      code: holding.code,
      ...(holding.issuer ? { issuer: holding.issuer } : {}),
      quantity: formatStroops(qtyStroops),
      estimatedUsdValue: usdValue !== null ? usdValue.toFixed(2) : null,
      usdRaw: usdValue,
      authorizationRestricted: restricted,
    };
  });

  const entries: AssetExposureEntry[] = preliminary
    .map((item) => ({
      canonical: item.canonical,
      assetType: item.assetType,
      code: item.code,
      ...(item.issuer ? { issuer: item.issuer } : {}),
      quantity: item.quantity,
      estimatedUsdValue: item.estimatedUsdValue,
      portfolioSharePct:
        valuationComplete && totalUsd > 0 && item.usdRaw !== null
          ? Number(((item.usdRaw / totalUsd) * 100).toFixed(2))
          : null,
      authorizationRestricted: item.authorizationRestricted,
    }))
    .sort((a, b) => {
      if (a.portfolioSharePct !== null && b.portfolioSharePct !== null) {
        return b.portfolioSharePct - a.portfolioSharePct;
      }
      return a.canonical.localeCompare(b.canonical);
    });

  return { entries, valuationComplete };
}
