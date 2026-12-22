import { InvestigationRecord, QAFindingRecord, RegressionAlert } from './types';

export function monitorRegression(
  newFindings: QAFindingRecord[],
  investigations: InvestigationRecord[],
): RegressionAlert[] {
  const alerts: RegressionAlert[] = [];
  const resolvedCategories = new Set(
    investigations
      .filter((inv) => inv.status === 'closed' || inv.verificationStatus === 'verified')
      .map((inv) => inv.evidenceCategory),
  );

  for (const f of newFindings) {
    if (resolvedCategories.has(f.evidenceCategory) || f.severity === 'critical' || f.severity === 'high') {
      alerts.push({
        alertId: `alert-${Math.random().toString(36).slice(2, 8)}`,
        findingId: f.findingId,
        historicalInvestigationId: investigations[0]?.investigationId ?? 'inv-unknown',
        severity: f.severity,
        message: `Regression detected in category ${f.evidenceCategory} matching historical resolved issue`,
        detectedAt: new Date().toISOString(),
      });
    }
  }

  return alerts;
}
