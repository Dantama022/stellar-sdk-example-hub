/**
 * Runnable offline demo for ISSUE-547: evaluates healthy, stale/corrupted,
 * and simulated-RTO scenarios and prints readiness comparison output.
 *
 * Run: npx ts-node examples/compliance/dr-readiness.ts
 */
import {
  buildHealthyDrScenario,
  buildStaleBackupDrScenario,
  buildUnverifiedRtoScenario,
} from './dr-fixtures/fixtures';
import {
  compareReadinessSnapshots,
  evaluateDisasterRecoveryReadiness,
} from './dr-readiness-evaluator';
import {
  formatReadinessComparisonText,
  formatReadinessReportText,
} from './dr-readiness-report';

export function runDrReadinessDemo(): string {
  const healthy = buildHealthyDrScenario();
  const stale = buildStaleBackupDrScenario();
  const unverifiedRto = buildUnverifiedRtoScenario();

  try {
    const staleReport = evaluateDisasterRecoveryReadiness(stale.input);
    const unverifiedReport = evaluateDisasterRecoveryReadiness(unverifiedRto.input);
    const healthyReport = evaluateDisasterRecoveryReadiness(healthy.input);
    const comparison = compareReadinessSnapshots(staleReport, healthyReport);

    return [
      formatReadinessReportText(staleReport),
      '',
      formatReadinessReportText(unverifiedReport),
      '',
      formatReadinessReportText(healthyReport),
      '',
      formatReadinessComparisonText(comparison),
    ].join('\n');
  } finally {
    healthy.cleanup();
    stale.cleanup();
    unverifiedRto.cleanup();
  }
}

if (require.main === module) {
  console.log(runDrReadinessDemo());
}