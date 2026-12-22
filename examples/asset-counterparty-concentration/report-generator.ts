import { ConcentrationReport } from './types';

export const CONCENTRATION_DISCLAIMER =
  'Concentration metrics are analytical indicators of dependency and are not financial risk advice or investment recommendations. Historical payment volume is distinct from current balance exposure.';

export function formatConcentrationReportAsJson(report: ConcentrationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatConcentrationReportAsConsole(report: ConcentrationReport): string {
  const lines: string[] = [
    '=== Asset Exposure & Counterparty Concentration Report ===',
    `Account:            ${report.accountId}`,
    `Network:            ${report.network}`,
    `Assets Held:        ${report.assets.length}`,
    `Issuers:            ${report.issuers.length}`,
    `Counterparties:     ${report.counterparties.length}`,
    `Valuation Complete: ${report.metrics.valuationAvailable}`,
    `Top-3 Asset Share:  ${report.metrics.topThreeAssetSharePct ?? 'unavailable'}%`,
    `Top-3 Issuer Share: ${report.metrics.topThreeIssuerCountSharePct}%`,
    `Top-3 Peer Tx Share:${report.metrics.topThreeCounterpartyTxSharePct}%`,
  ];

  if (report.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const w of report.warnings) {
      lines.push(`  ! ${w}`);
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}
