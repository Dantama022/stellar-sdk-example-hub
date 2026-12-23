import * as fs from 'fs';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';
import { verifyBackupBundle } from '../../examples/compliance/backup-integrity-verifier';

describe('ISSUE-548 Recovery Drill Orchestrator', () => {
  test('executes full happy-path drill, validates lifecycle, measures RTO, and cleans up', () => {
    const ws = createDrillFixtureWorkspace('drill-orch-happy-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-happy',
        scenario: getDrillScenarioById('scenario-full-restore-happy')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-1',
        startedAt: ws.drillStartedAt,
      });

      expect(result.status).toBe('passed');
      expect(result.matchedExpectation).toBe(true);
      expect(result.validationResult?.valid).toBe(true);
      expect(result.measuredTiming?.totalRecoverySeconds).toBeLessThanOrEqual(300);
      expect(result.readinessReport?.overallStatus).toBe('ready');
      expect(result.cleanupPerformed).toBe(true);
      expect(fs.existsSync(ws.destinationDir)).toBe(false);
    } finally {
      ws.cleanup();
    }
  });

  test('dry-run mode previews steps without writing restored files', () => {
    const ws = createDrillFixtureWorkspace('drill-orch-dry-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-dry',
        scenario: getDrillScenarioById('scenario-dry-run-preview')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        startedAt: ws.drillStartedAt,
      });

      expect(result.status).toBe('passed');
      expect(result.measuredTiming).toBeUndefined();
      expect(fs.existsSync(ws.destinationDir)).toBe(false);
    } finally {
      ws.cleanup();
    }
  });

  test('rejects tampered clone without mutating original backup bundle', () => {
    const ws = createDrillFixtureWorkspace('drill-orch-tamper-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-tamper',
        scenario: getDrillScenarioById('scenario-tampered-backup-rejection')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-2',
        startedAt: ws.drillStartedAt,
      });

      expect(result.status).toBe('failed');
      expect(result.matchedExpectation).toBe(true);
      expect(result.issues.some((i) => i.code === 'digest_mismatch')).toBe(true);

      // Confirm original backup stayed intact.
      const recheck = verifyBackupBundle(ws.validBackupDir, ws.drillStartedAt);
      expect(recheck.recoverable).toBe(true);
    } finally {
      ws.cleanup();
    }
  });

  test('flags RTO breach when simulated duration exceeds target', () => {
    const ws = createDrillFixtureWorkspace('drill-orch-rto-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-rto-fail',
        scenario: getDrillScenarioById('scenario-rto-overrun')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-3',
        startedAt: ws.drillStartedAt,
      });

      expect(result.status).toBe('failed');
      expect(result.matchedExpectation).toBe(true);
      expect(result.issues.some((i) => i.code === 'rto_breached')).toBe(true);
    } finally {
      ws.cleanup();
    }
  });

  test('blocks unsafe drill missing authorization or overlapping source directory', () => {
    const ws = createDrillFixtureWorkspace('drill-orch-block-');
    try {
      const result = runRecoveryDrill({
        drillId: 'drill-blocked',
        scenario: getDrillScenarioById('scenario-full-restore-happy')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.sourceDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        startedAt: ws.drillStartedAt,
      });

      expect(result.status).toBe('blocked_safety');
      expect(result.safetyEvaluation.safeToProceed).toBe(false);
    } finally {
      ws.cleanup();
    }
  });
});