/**
 * Runnable offline demo for ISSUE-549: executes synthetic drills via ISSUE-548,
 * analyzes results, classifies unexpected failures, tracks a remediation through
 * verification, checks effectiveness, and detects regressions.
 *
 * Run: npx ts-node examples/compliance/drill-analysis.ts
 */
import * as path from 'path';
import {
  buildDrillAnalysisReport,
  formatDrillAnalysisReportText,
} from './drill-analysis-report';
import { classifyDrillFailures } from './drill-failure-classifier';
import { createDrillFixtureWorkspace } from './drill-fixtures/fixtures';
import { runRecoveryDrill } from './drill-orchestrator';
import { detectDrillRegressions } from './drill-regression-detector';
import { evaluateDrillRemediationEffectiveness } from './drill-remediation-effectiveness';
import {
  createRemediationFromClassification,
  transitionRemediationStatus,
} from './drill-remediation-tracker';
import { analyzeDrillSuite } from './drill-results-analyzer';
import { getDrillScenarioById } from './drill-scenario-library';
import { DrillScenarioDefinition } from './drill-types';

export function runDrillAnalysisDemo(): string {
  const ws = createDrillFixtureWorkspace('stellar-drill-analysis-demo-');
  try {
    const happyScenario = getDrillScenarioById('scenario-full-restore-happy')!;
    const rtoOverrunCustom: DrillScenarioDefinition = {
      ...happyScenario,
      rtoTargetSeconds: 300,
      faultInjection: {
        point: 'simulate_rto_overrun',
        simulatedTotalRecoverySeconds: 450,
        description: 'Unexpected latency spike during restoration.',
      },
    };

    // 1. Baseline passing drill.
    const baselineHappy = runRecoveryDrill({
      drillId: 'drill-base-001',
      scenario: happyScenario,
      backupId: ws.backupId,
      backupDir: ws.validBackupDir,
      sourceDir: ws.sourceDir,
      destinationDir: path.join(ws.root, 'restore-base'),
      checkpointDir: ws.checkpointDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-100',
      startedAt: '2026-12-22T12:10:00.000Z',
    });

    // 2. Subsequent drill experiencing unexpected RTO regression.
    const regressedRun = runRecoveryDrill({
      drillId: 'drill-curr-001',
      scenario: rtoOverrunCustom,
      backupId: ws.backupId,
      backupDir: ws.validBackupDir,
      sourceDir: ws.sourceDir,
      destinationDir: path.join(ws.root, 'restore-curr'),
      checkpointDir: ws.checkpointDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-101',
      startedAt: '2026-12-22T12:20:00.000Z',
    });

    // 3. Classify failures & track remediation lifecycle.
    const findings = classifyDrillFailures(regressedRun, []);
    let remediation = createRemediationFromClassification({
      remediationId: 'rem-rto-001',
      title: 'Eliminate restoration latency bottleneck',
      owner: 'infra-owner-bob',
      targetCompletionDate: '2026-12-29T00:00:00.000Z',
      createdAt: '2026-12-22T12:30:00.000Z',
      classification: findings[0],
    });
    remediation = transitionRemediationStatus(remediation, {
      nextStatus: 'in_progress',
      changedBy: 'infra-owner-bob',
      changedAt: '2026-12-22T12:40:00.000Z',
      note: 'Investigating I/O overhead during dataset rewrite.',
    });
    remediation = transitionRemediationStatus(remediation, {
      nextStatus: 'implemented',
      changedBy: 'infra-owner-bob',
      changedAt: '2026-12-22T13:00:00.000Z',
      note: 'Applied buffered write optimization.',
    });

    // 4. Follow-up verification drill after fix.
    const postFixRun = runRecoveryDrill({
      drillId: 'drill-post-001',
      scenario: happyScenario,
      backupId: ws.backupId,
      backupDir: ws.validBackupDir,
      sourceDir: ws.sourceDir,
      destinationDir: path.join(ws.root, 'restore-post'),
      checkpointDir: ws.checkpointDir,
      inventory: ws.datasets,
      storageLocations: ws.storageLocations,
      authorizedBy: 'dr-lead-alice',
      authorizationTicket: 'CHG-2026-102',
      startedAt: '2026-12-22T13:15:00.000Z',
    });

    const effectiveness = evaluateDrillRemediationEffectiveness({
      remediation,
      preDrills: [regressedRun],
      postDrills: [postFixRun],
      evaluatedAt: '2026-12-22T14:00:00.000Z',
      observationWindowDays: 14,
      minPostDrillRuns: 1,
      requirePassingPostDrill: true,
      maxRtoSeconds: 300,
    });

    if (effectiveness.isEffective) {
      remediation = transitionRemediationStatus(remediation, {
        nextStatus: 'verified',
        changedBy: 'dr-lead-alice',
        changedAt: '2026-12-22T14:05:00.000Z',
        note: 'Verified passing post-fix drill within RTO target.',
        verificationDrillId: postFixRun.drillId,
      });
    }

    const suiteAnalysis = analyzeDrillSuite('suite-2026-001', '2026-12-22T14:10:00.000Z', [
      baselineHappy,
      regressedRun,
      postFixRun,
    ]);

    const regressionReport = detectDrillRegressions({
      reportId: 'reg-2026-001',
      detectedAt: '2026-12-22T14:10:00.000Z',
      baselineDrills: [baselineHappy],
      currentDrills: [regressedRun],
      remediations: [remediation],
    });

    const report = buildDrillAnalysisReport({
      reportId: 'rpt-drill-analysis-001',
      generatedAt: '2026-12-22T14:10:00.000Z',
      suiteAnalysis,
      remediations: [remediation],
      effectivenessResults: [effectiveness],
      regressionReport,
    });

    return formatDrillAnalysisReportText(report);
  } finally {
    ws.cleanup();
  }
}

if (require.main === module) {
  console.log(runDrillAnalysisDemo());
}