import {
  buildHealthyDrScenario,
  buildStaleBackupDrScenario,
  buildUnverifiedRtoScenario,
} from '../../examples/compliance/dr-fixtures/fixtures';
import {
  compareReadinessSnapshots,
  evaluateDisasterRecoveryReadiness,
} from '../../examples/compliance/dr-readiness-evaluator';
import {
  formatReadinessComparisonText,
  formatReadinessReportJson,
  formatReadinessReportText,
} from '../../examples/compliance/dr-readiness-report';

describe('ISSUE-547 DR Readiness Evaluator & Reporting', () => {
  test('reports ready with full score for healthy scenario', () => {
    const scenario = buildHealthyDrScenario();
    try {
      const report1 = evaluateDisasterRecoveryReadiness(scenario.input);
      const report2 = evaluateDisasterRecoveryReadiness(scenario.input);

      expect(report1.overallStatus).toBe('ready');
      expect(report1.score.totalScore).toBe(100);
      expect(report1.blockers).toHaveLength(0);
      expect(formatReadinessReportJson(report1)).toBe(formatReadinessReportJson(report2));
      expect(formatReadinessReportText(report1)).toContain('OVERALL'.replace('OVERALL', 'Overall Status: READY'));
    } finally {
      scenario.cleanup();
    }
  });

  test('gates status to not_ready on stale backups and RPO breaches', () => {
    const stale = buildStaleBackupDrScenario();
    const healthy = buildHealthyDrScenario();
    try {
      const staleReport = evaluateDisasterRecoveryReadiness(stale.input);
      const healthyReport = evaluateDisasterRecoveryReadiness(healthy.input);

      expect(staleReport.overallStatus).toBe('not_ready');
      expect(staleReport.blockers.length).toBeGreaterThan(0);
      expect(staleReport.recommendations[0].priority).toBe('critical');

      const comparison = compareReadinessSnapshots(staleReport, healthyReport);
      expect(comparison.trend).toBe('improved');
      expect(comparison.scoreDelta).toBeGreaterThan(0);
      expect(formatReadinessComparisonText(comparison)).toContain('not_ready -> ready');
    } finally {
      stale.cleanup();
      healthy.cleanup();
    }
  });

  test('gates status to unverified when only simulated RTO timing is supplied', () => {
    const scenario = buildUnverifiedRtoScenario();
    try {
      const report = evaluateDisasterRecoveryReadiness(scenario.input);
      expect(report.overallStatus).toBe('unverified');
      expect(
        report.recommendations.some((r) => r.action.includes('controlled restoration drill')),
      ).toBe(true);
    } finally {
      scenario.cleanup();
    }
  });
});