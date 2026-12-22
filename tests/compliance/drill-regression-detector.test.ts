import * as path from 'path';
import { classifyDrillFailures } from '../../examples/compliance/drill-failure-classifier';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { detectDrillRegressions } from '../../examples/compliance/drill-regression-detector';
import {
  createRemediationFromClassification,
  transitionRemediationStatus,
} from '../../examples/compliance/drill-remediation-tracker';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';
import { DrillScenarioDefinition } from '../../examples/compliance/drill-types';

describe('ISSUE-549 Drill Regression Detector', () => {
  test('detects pass-to-fail, RTO degradation, and recurring verified remediations', () => {
    const ws = createDrillFixtureWorkspace('reg-det-');
    try {
      const happy = getDrillScenarioById('scenario-full-restore-happy')!;
      const regressedScenario: DrillScenarioDefinition = {
        ...happy,
        rtoTargetSeconds: 300,
        faultInjection: {
          point: 'simulate_rto_overrun',
          simulatedTotalRecoverySeconds: 600,
        },
      };

      const baseline = runRecoveryDrill({
        drillId: 'reg-base-1',
        scenario: happy,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-base'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-501',
        startedAt: '2026-12-22T12:00:00.000Z',
      });

      const current = runRecoveryDrill({
        drillId: 'reg-curr-1',
        scenario: regressedScenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-curr'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-502',
        startedAt: '2026-12-22T12:20:00.000Z',
      });

      const cls = classifyDrillFailures(current, [])[0];
      let resolvedRem = createRemediationFromClassification({
        remediationId: 'rem-hist-1',
        title: 'Previously fixed RTO breach',
        owner: 'bob',
        targetCompletionDate: '2026-12-20T00:00:00.000Z',
        createdAt: '2026-12-10T00:00:00.000Z',
        classification: cls,
      });
      resolvedRem = transitionRemediationStatus(resolvedRem, {
        nextStatus: 'in_progress',
        changedBy: 'bob',
        changedAt: '2026-12-11T00:00:00.000Z',
        note: 'Started',
      });
      resolvedRem = transitionRemediationStatus(resolvedRem, {
        nextStatus: 'implemented',
        changedBy: 'bob',
        changedAt: '2026-12-12T00:00:00.000Z',
        note: 'Implemented',
      });
      resolvedRem = transitionRemediationStatus(resolvedRem, {
        nextStatus: 'verified',
        changedBy: 'alice',
        changedAt: '2026-12-13T00:00:00.000Z',
        note: 'Verified earlier',
        verificationDrillId: baseline.drillId,
      });

      const report = detectDrillRegressions({
        reportId: 'reg-rpt-1',
        detectedAt: '2026-12-22T12:30:00.000Z',
        baselineDrills: [baseline],
        currentDrills: [current],
        remediations: [resolvedRem],
      });

      expect(report.hasCriticalRegression).toBe(true);
      expect(report.regressedScenarioIds).toEqual([happy.scenarioId]);
      expect(
        report.alerts.some((a) => a.regressionType === 'previously_resolved_failure'),
      ).toBe(true);
      expect(report.alerts.some((a) => a.regressionType === 'pass_to_fail_transition')).toBe(true);
      expect(report.alerts.some((a) => a.regressionType === 'rto_degradation')).toBe(true);
      expect(report.alerts.some((a) => a.regressionType === 'new_unexpected_failure')).toBe(true);
    } finally {
      ws.cleanup();
    }
  });

  test('reports no alerts when current drill stays healthy and within RTO baseline', () => {
    const ws = createDrillFixtureWorkspace('reg-clean-');
    try {
      const happy = getDrillScenarioById('scenario-full-restore-happy')!;
      const run1 = runRecoveryDrill({
        drillId: 'reg-ok-1',
        scenario: happy,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-1'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-503',
        startedAt: '2026-12-22T12:00:00.000Z',
      });
      const run2 = runRecoveryDrill({
        drillId: 'reg-ok-2',
        scenario: happy,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-2'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-504',
        startedAt: '2026-12-22T12:10:00.000Z',
      });

      const report = detectDrillRegressions({
        reportId: 'reg-rpt-ok',
        detectedAt: '2026-12-22T12:30:00.000Z',
        baselineDrills: [run1],
        currentDrills: [run2],
      });

      expect(report.alerts).toHaveLength(0);
      expect(report.hasCriticalRegression).toBe(false);
    } finally {
      ws.cleanup();
    }
  });
});