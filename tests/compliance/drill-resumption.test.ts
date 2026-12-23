import * as fs from 'fs';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { loadDrillCheckpoint } from '../../examples/compliance/drill-checkpoint-store';
import { resumeRecoveryDrill, runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';

describe('ISSUE-548 Drill Interruption & Resumption', () => {
  test('pauses after injected dataset interruption and resumes to clean completion', () => {
    const ws = createDrillFixtureWorkspace('drill-resume-test-');
    try {
      const interruptScenario = getDrillScenarioById('scenario-interrupted-restore-resume')!;
      const paused = runRecoveryDrill({
        drillId: 'drill-resumable',
        scenario: interruptScenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-9',
        startedAt: ws.drillStartedAt,
      });

      expect(paused.status).toBe('paused_checkpoint');
      expect(paused.matchedExpectation).toBe(true);
      expect(paused.checkpointPath).not.toBeNull();

      const checkpoint = loadDrillCheckpoint(ws.checkpointDir, 'drill-resumable');
      expect(checkpoint?.nextPhase).toBe('controlled_restoration');
      expect(checkpoint?.completedPhases).toContain('backup_verification');

      const happyScenario = getDrillScenarioById('scenario-full-restore-happy')!;
      const resumed = resumeRecoveryDrill(ws.checkpointDir, 'drill-resumable', {
        resumedAt: '2026-12-22T12:20:00.000Z',
        sourceDir: ws.sourceDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        scenario: happyScenario,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-9',
      });

      expect(resumed.status).toBe('passed');
      expect(resumed.resumedFromCheckpoint).toBe(true);
      expect(resumed.validationResult?.valid).toBe(true);
      expect(resumed.restorationExecution?.restoredDatasetIds).toHaveLength(ws.datasets.length);
      expect(loadDrillCheckpoint(ws.checkpointDir, 'drill-resumable')).toBeNull();
      expect(fs.existsSync(ws.destinationDir)).toBe(false);
    } finally {
      ws.cleanup();
    }
  });

  test('supports explicit abort before validation and resumes remaining phases', () => {
    const ws = createDrillFixtureWorkspace('drill-abort-test-');
    try {
      const scenario = getDrillScenarioById('scenario-full-restore-happy')!;
      const aborted = runRecoveryDrill({
        drillId: 'drill-aborted',
        scenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-10',
        startedAt: ws.drillStartedAt,
        abortBeforePhase: 'post_restore_validation',
      });

      expect(aborted.status).toBe('aborted');
      const checkpoint = loadDrillCheckpoint(ws.checkpointDir, 'drill-aborted');
      expect(checkpoint?.nextPhase).toBe('post_restore_validation');

      const resumed = resumeRecoveryDrill(ws.checkpointDir, 'drill-aborted', {
        resumedAt: '2026-12-22T12:25:00.000Z',
        sourceDir: ws.sourceDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        scenario,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-10',
      });

      expect(resumed.status).toBe('passed');
      expect(resumed.resumedFromCheckpoint).toBe(true);
      expect(resumed.steps.find((s) => s.phase === 'backup_verification')?.resumedFromCheckpoint).toBe(
        false,
      );
      expect(
        resumed.steps.find((s) => s.phase === 'post_restore_validation')?.resumedFromCheckpoint,
      ).toBe(true);
    } finally {
      ws.cleanup();
    }
  });
});