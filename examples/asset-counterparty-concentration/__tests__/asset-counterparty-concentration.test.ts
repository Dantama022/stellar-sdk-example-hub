import {
  analyzeAssetExposure,
  analyzeCounterpartyConcentration,
  analyzeIssuerConcentration,
  computeConcentrationMetrics,
} from '../index';

describe('asset-counterparty-concentration', () => {
  it('keeps identical asset codes from different issuers distinct', () => {
    const { entries, valuationComplete } = analyzeAssetExposure([
      { assetType: 'credit_alphanum4', code: 'USDC', issuer: 'GISSUER1', canonical: 'USDC:GISSUER1', balance: '100.0000000' },
      { assetType: 'credit_alphanum4', code: 'USDC', issuer: 'GISSUER2', canonical: 'USDC:GISSUER2', balance: '50.0000000' },
    ]);
    expect(entries).toHaveLength(2);
    expect(valuationComplete).toBe(false);
    expect(entries.every((e) => e.estimatedUsdValue === null)).toBe(true);

    const issuers = analyzeIssuerConcentration(entries);
    expect(issuers).toHaveLength(2);
    expect(issuers[0].issuedHoldingCountSharePct).toBe(50);
  });

  it('computes valuation-based shares when complete prices are supplied', () => {
    const { entries, valuationComplete } = analyzeAssetExposure(
      [
        { assetType: 'native', code: 'XLM', canonical: 'native', balance: '100.0000000' },
        { assetType: 'credit_alphanum4', code: 'USDC', issuer: 'GISS1', canonical: 'USDC:GISS1', balance: '100.0000000' },
      ],
      { native: '1', 'USDC:GISS1': '3' },
    );
    expect(valuationComplete).toBe(true);
    const issuers = analyzeIssuerConcentration(entries);
    const cps = analyzeCounterpartyConcentration('GME', [
      { transactionHash: 't1', createdAt: '2026-01-01T00:00:00.000Z', from: 'GME', to: 'GP1', assetCanonical: 'native', amount: '10' },
    ]);
    const { metrics } = computeConcentrationMetrics(entries, issuers, cps, valuationComplete);
    expect(metrics.largestAssetSharePct).toBe(75);
  });
});
