import * as path from 'path';
import { classifyDrillFailures } from '../../examples/compliance/drill-failure-classifier';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { evaluateDrillRemediationEffectiveness } from '../../examples/compliance/drill-remediation-effectiveness';
import {
  createRemediationFromClassification,
  transitionRemediationStatus,
} from '../../examples/compliance/drill-remediation-tracker';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';
import { DrillScenarioDefinition } from '../../examples/compliance/drill-types';

describe('ISSUE-549 Drill Remediation Effectiveness', () => {
  test('distinguishes not_implemented, insufficient_evidence, ineffective, and effective', () => {
    const ws = createDrillFixtureWorkspace('eff-test-');
    try {
      const happy = getDrillScenarioById('scenario-full-restore-happy')!;
      const failingScenario: DrillScenarioDefinition = {
        ...happy,
        rtoTargetSeconds: 300,
        faultInjection: {
          point: 'simulate_rto_overrun',
          simulatedTotalRecoverySeconds: 500,
        },
      };

      const preFail = runRecoveryDrill({
        drillId: 'eff-pre-1',
        scenario: failingScenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-pre'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-401',
        startedAt: '2026-12-22T12:00:00.000Z',
      });

      const cls = classifyDrillFailures(preFail, [])[0];
      let rem = createRemediationFromClassification({
        remediationId: 'rem-eff-1',
        title: 'Reduce restore duration',
        owner: 'bob',
        targetCompletionDate: '2026-12-29T00:00:00.000Z',
        createdAt: '2026-12-22T12:05:00.000Z',
        classification: cls,
      });

      const dryRunPost = runRecoveryDrill({
        drillId: 'eff-dry-1',
        scenario: getDrillScenarioById('scenario-dry-run-preview')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-dry'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        startedAt: '2026-12-22T12:30:00.000Z',
      });

      // Open status -> not_implemented
      expect(
        evaluateDrillRemediationEffectiveness({
          remediation: rem,
          preDrills: [preFail],
          postDrills: [dryRunPost],
          evaluatedAt: '2026-12-22T14:00:00.000Z',
          observationWindowDays: 7,
          minPostDrillRuns: 1,
          requirePassingPostDrill: true,
        }).verdict,
      ).toBe('not_implemented');

      rem = transitionRemediationStatus(rem, {
        nextStatus: 'in_progress',
        changedBy: 'bob',
        changedAt: '2026-12-22T12:10:00.000Z',
        note: 'Working',
      });
      rem = transitionRemediationStatus(rem, {
        nextStatus: 'implemented',
        changedBy: 'bob',
        changedAt: '2026-12-22T12:20:00.000Z',
        note: 'Done',
      });

      // Dry-run excluded -> insufficient_evidence
      const insEff = evaluateDrillRemediationEffectiveness({
        remediation: rem,
        preDrills: [preFail],
        postDrills: [dryRunPost],
        evaluatedAt: '2026-12-22T14:00:00.000Z',
        observationWindowDays: 7,
        minPostDrillRuns: 1,
        requirePassingPostDrill: true,
      });
      expect(insEff.verdict).toBe('insufficient_evidence');
      expect(insEff.excludedPostDrillCount).toBe(1);

      // Post-fix run still fails -> ineffective
      const postFail = runRecoveryDrill({
        drillId: 'eff-post-fail',
        scenario: failingScenario,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-pf'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-402',
        startedAt: '2026-12-22T12:40:00.000Z',
      });
      const badEff = evaluateDrillRemediationEffectiveness({
        remediation: rem,
        preDrills: [preFail],
        postDrills: [postFail],
        evaluatedAt: '2026-12-22T14:00:00.000Z',
        observationWindowDays: 7,
        minPostDrillRuns: 1,
        requirePassingPostDrill: true,
      });
      expect(badEff.verdict).toBe('ineffective');
      expect(badEff.isEffective).toBe(false);

      // Clean passing post-fix run -> effective
      const postPass = runRecoveryDrill({
        drillId: 'eff-post-pass',
        scenario: happy,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: path.join(ws.root, 'd-pp'),
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-403',
        startedAt: '2026-12-22T13:00:00.000Z',
      });
      const goodEff = evaluateDrillRemediationEffectiveness({
        remediation: rem,
        preDrills: [preFail],
        postDrills: [postPass],
        evaluatedAt: '2026-12-22T14:00:00.000Z',
        observationWindowDays: 7,
        minPostDrillRuns: 1,
        requirePassingPostDrill: true,
        maxRtoSeconds: 300,
      });
      expect(goodEff.verdict).toBe('effective');
      expect(goodEff.isEffective).toBe(true);
      expect(goodEff.rtoDeltaSeconds).toBeLessThan(0);
    } finally {
      ws.cleanup();
    }
  });
});