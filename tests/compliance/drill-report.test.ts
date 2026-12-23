import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import {
  formatDrillResultJson,
  formatDrillResultText,
  formatDrillSuiteSummaryText,
} from '../../examples/compliance/drill-report';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';

describe('ISSUE-548 Drill Reporting', () => {
  test('produces deterministic JSON and readable text summaries', () => {
    const ws = createDrillFixtureWorkspace('drill-report-test-');
    try {
      const scenario = getDrillScenarioById('scenario-selected-lifecycle-restore')!;
      const result1 = runRecoveryDrill({
        drillId: 'drill-rpt-1',
        scenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-11',
        startedAt: ws.drillStartedAt,
      });
      const result2 = runRecoveryDrill({
        drillId: 'drill-rpt-1',
        scenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-11',
        startedAt: ws.drillStartedAt,
      });

      const norm1 = JSON.parse(formatDrillResultJson(result1));
      const norm2 = JSON.parse(formatDrillResultJson(result2));
      expect(norm1.status).toBe('passed');
      expect(norm1.steps).toEqual(norm2.steps);
      expect(norm1.issues).toEqual(norm2.issues);

      const text = formatDrillResultText(result1);
      expect(text).toContain('Recovery Drill Report: drill-rpt-1');
      expect(text).toContain('Status: PASSED');
      expect(text).toContain('cloud failover');

      const summary = formatDrillSuiteSummaryText([result1]);
      expect(summary).toContain('1/1 matched expected outcomes');
    } finally {
      ws.cleanup();
    }
  });

  test('fails safely on incomplete backup missing dependency', () => {
    const ws = createDrillFixtureWorkspace('drill-inc-test-');
    try {
      const scenario = getDrillScenarioById('scenario-missing-dependency-halt')!;
      const result = runRecoveryDrill({
        drillId: 'drill-incomplete',
        scenario,
        backupId: ws.incompleteBackupId,
        backupDir: ws.incompleteBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-12',
        startedAt: ws.drillStartedAt,
      });

      expect(result.status).toBe('failed');
      expect(result.matchedExpectation).toBe(true);
      expect(result.issues.some((i) => i.code === 'incomplete_manifest')).toBe(true);
    } finally {
      ws.cleanup();
    }
  });
});