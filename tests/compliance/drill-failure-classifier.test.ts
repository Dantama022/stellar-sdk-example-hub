import { classifyDrillFailures } from '../../examples/compliance/drill-failure-classifier';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';

describe('ISSUE-549 Drill Failure Classifier', () => {
  test('classifies expected tampered-backup digest mismatch accurately', () => {
    const ws = createDrillFixtureWorkspace('cls-tamper-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-cls-tamper',
        scenario: getDrillScenarioById('scenario-tampered-backup-rejection')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-201',
        startedAt: ws.drillStartedAt,
      });

      const classifications = classifyDrillFailures(result);
      const digestCls = classifications.find((c) => c.issueCode === 'digest_mismatch');
      expect(digestCls).toBeDefined();
      expect(digestCls?.category).toBe('integrity_corruption');
      expect(digestCls?.severity).toBe('critical');
      expect(digestCls?.expectedByScenario).toBe(true);
      expect(digestCls?.fingerprint).toContain('integrity_corruption:backup_verification:digest_mismatch');
    } finally {
      ws.cleanup();
    }
  });

  test('synthesizes operational_interruption when aborted without explicit issue items', () => {
    const ws = createDrillFixtureWorkspace('cls-abort-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-cls-abort',
        scenario: getDrillScenarioById('scenario-full-restore-happy')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-202',
        startedAt: ws.drillStartedAt,
        abortBeforePhase: 'post_restore_validation',
      });

      const classifications = classifyDrillFailures(result);
      expect(classifications).toHaveLength(1);
      expect(classifications[0].category).toBe('operational_interruption');
      expect(classifications[0].expectedByScenario).toBe(false);
    } finally {
      ws.cleanup();
    }
  });
});