/**
 * Runnable offline demo for ISSUE-554: loads historical and evaluation
 * telemetry fixtures, calculates baselines, detects anomalies, correlates
 * dependency degradation with downstream processing delays while keeping
 * unrelated spikes separate, reconstructs incident timelines, ranks
 * root-cause hypotheses, and prints a readable investigation report.
 *
 * Run: npx ts-node examples/compliance/telemetry-anomaly-detection.ts
 */
import { DEFAULT_ANOMALY_RULES } from './anomaly-detector';
import { createAnomalyFixtures } from './anomaly-fixtures/fixtures';
import {
  buildAnomalyInvestigationReport,
  formatAnomalyReportText,
} from './anomaly-investigation-report';

export function runTelemetryAnomalyDemo(): string {
  const fx = createAnomalyFixtures();
  const report = buildAnomalyInvestigationReport({
    reportId: 'air-2026-12-22-001',
    generatedAt: fx.evaluatedAt,
    historicalObservations: fx.historicalObservations,
    evaluationObservations: fx.evaluationObservations,
    rules: DEFAULT_ANOMALY_RULES,
    dependencies: fx.dependencies,
  });
  return formatAnomalyReportText(report);
}

if (require.main === module) {
  console.log(runTelemetryAnomalyDemo());
}