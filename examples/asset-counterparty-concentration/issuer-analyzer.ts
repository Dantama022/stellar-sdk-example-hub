import { AssetExposureEntry, IssuerExposureEntry } from './types';

export function analyzeIssuerConcentration(assets: AssetExposureEntry[]): IssuerExposureEntry[] {
  const issuedAssets = assets.filter((a) => Boolean(a.issuer));
  const totalIssuedCount = issuedAssets.length;
  const byIssuer = new Map<string, AssetExposureEntry[]>();

  for (const asset of issuedAssets) {
    const issuer = asset.issuer as string;
    const list = byIssuer.get(issuer) ?? [];
    list.push(asset);
    byIssuer.set(issuer, list);
  }

  const totalIssuedUsd = issuedAssets.reduce(
    (acc, a) => acc + (a.estimatedUsdValue !== null ? Number(a.estimatedUsdValue) : 0),
    0,
  );
  const allIssuedHaveUsd =
    issuedAssets.length > 0 && issuedAssets.every((a) => a.estimatedUsdValue !== null);

  return Array.from(byIssuer.entries())
    .map(([issuer, list]) => {
      const issuerUsd = allIssuedHaveUsd
        ? list.reduce((acc, a) => acc + Number(a.estimatedUsdValue), 0)
        : null;
      return {
        issuer,
        assetCanonicals: list.map((a) => a.canonical).sort(),
        assetCount: list.length,
        issuedHoldingCountSharePct:
          totalIssuedCount > 0 ? Number(((list.length / totalIssuedCount) * 100).toFixed(2)) : 0,
        estimatedUsdValue: issuerUsd !== null ? issuerUsd.toFixed(2) : null,
        estimatedValueSharePct:
          issuerUsd !== null && totalIssuedUsd > 0
            ? Number(((issuerUsd / totalIssuedUsd) * 100).toFixed(2))
            : null,
      };
    })
    .sort((a, b) => b.issuedHoldingCountSharePct - a.issuedHoldingCountSharePct);
}
