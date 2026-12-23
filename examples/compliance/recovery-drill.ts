/**
 * Runnable offline demo for ISSUE-548: executes a full passing drill,
 * an interrupted drill resumed from a verified checkpoint, and a tampered-backup
 * rejection drill without altering source or backup files.
 *
 * Run: npx ts-node examples/compliance/recovery-drill.ts
 */
import * as path from 'path';
import { createDrillFixtureWorkspace } from './drill-fixtures/fixtures';
import { resumeRecoveryDrill, runRecoveryDrill } from './drill-orchestrator';
import { formatDrillResultText, formatDrillSuiteSummaryText } from './drill-report';
import { getDrillScenarioById } from './drill-scenario-library';

export function runRecoveryDrillDemo(): string {
  const ws = createDrillFixtureWorkspace('stellar-drill-demo-');
  try {
    const happyScenario = getDrillScenarioById('scenario-full-restore-happy')!;
    const happyResult = runRecoveryDrill({
      drillId: 'drill-happy-001',
      scenario: happyScenario,
      backupId: ws.backupId,
      backupDir: ws.validBackupDir,
      sourceDir: ws.sourceDir,
      destinationDir: path.join(ws.root, 'restore-happy'),
      checkpointDir: ws.checkpointDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-001',
      startedAt: ws.drillStartedAt,
    });

    const tamperScenario = getDrillScenarioById('scenario-tampered-backup-rejection')!;
    const tamperResult = runRecoveryDrill({
      drillId: 'drill-tamper-001',
      scenario: tamperScenario,
      backupId: ws.backupId,
      backupDir: ws.validBackupDir,
      sourceDir: ws.sourceDir,
      destinationDir: path.join(ws.root, 'restore-tamper'),
      checkpointDir: ws.checkpointDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-002',
      startedAt: ws.drillStartedAt,
    });

    const interruptScenario = getDrillScenarioById('scenario-interrupted-restore-resume')!;
    const pausedResult = runRecoveryDrill({
      drillId: 'drill-resume-001',
      scenario: interruptScenario,
      backupId: ws.backupId,
      backupDir: ws.validBackupDir,
      sourceDir: ws.sourceDir,
      destinationDir: path.join(ws.root, 'restore-resume'),
      checkpointDir: ws.checkpointDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-003',
      startedAt: ws.drillStartedAt,
      safetyPolicy: { cleanupDestinationAfterDrill: true },
    });

    const resumedResult = resumeRecoveryDrill(ws.checkpointDir, 'drill-resume-001', {
      resumedAt: '2026-12-22T12:20:00.000Z',
      sourceDir: ws.sourceDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      scenario: happyScenario,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-003',
    });

    return [
      formatDrillSuiteSummaryText([happyResult, tamperResult, pausedResult, resumedResult]),
      '',
      formatDrillResultText(happyResult),
      '',
      formatDrillResultText(resumedResult),
    ].join('\n');
  } finally {
    ws.cleanup();
  }
}

if (require.main === module) {
  console.log(runRecoveryDrillDemo());
}