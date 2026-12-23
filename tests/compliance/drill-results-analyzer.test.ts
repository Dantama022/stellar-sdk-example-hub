import * as path from 'path';
import {
  buildDrillAnalysisReport,
  formatDrillAnalysisReportJson,
  formatDrillAnalysisReportText,
} from '../../examples/compliance/drill-analysis-report';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { analyzeDrillSuite } from '../../examples/compliance/drill-results-analyzer';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';

describe('ISSUE-549 Drill Results Analyzer & Reporting', () => {
  test('aggregates suite metrics deterministically and separates expected vs unexpected issues', () => {
    const ws = createDrillFixtureWorkspace('analyzer-suite-');
    try {
      const happy = runRecoveryDrill({
        drillId: 'drill-a-happy',
        scenario: getDrillScenarioById('scenario-full-restore-happy')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd1'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-301',
        startedAt: ws.drillStartedAt,
      });

      const expectedTamper = runRecoveryDrill({
        drillId: 'drill-b-tamper',
        scenario: getDrillScenarioById('scenario-tampered-backup-rejection')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd2'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-302',
        startedAt: ws.drillStartedAt,
      });

      const suite1 = analyzeDrillSuite('suite-1', '2026-12-22T14:00:00.000Z', [
        expectedTamper,
        happy,
      ]);
      const suite2 = analyzeDrillSuite('suite-1', '2026-12-22T14:00:00.000Z', [
        happy,
        expectedTamper,
      ]);

      expect(suite1.totalDrills).toBe(2);
      expect(suite1.passedCount).toBe(1);
      expect(suite1.failedCount).toBe(1);
      expect(suite1.expectationMatchRate).toBe(1);
      expect(suite1.unexpectedFailureCount).toBe(0);
      expect(suite1.failuresByCategory.integrity_corruption).toBe(1);
      expect(suite1.averageMeasuredRtoSeconds).not.toBeNull();

      const report1 = buildDrillAnalysisReport({
        reportId: 'rpt-suite-1',
        generatedAt: '2026-12-22T14:00:00.000Z',
        suiteAnalysis: suite1,
        remediations: [],
        effectivenessResults: [],
      });
      const report2 = buildDrillAnalysisReport({
        reportId: 'rpt-suite-1',
        generatedAt: '2026-12-22T14:00:00.000Z',
        suiteAnalysis: suite2,
        remediations: [],
        effectivenessResults: [],
      });

      expect(formatDrillAnalysisReportJson(report1)).toBe(formatDrillAnalysisReportJson(report2));
      expect(formatDrillAnalysisReportText(report1)).toContain('Expectation Match Rate: 100%');
    } finally {
      ws.cleanup();
    }
  });
});