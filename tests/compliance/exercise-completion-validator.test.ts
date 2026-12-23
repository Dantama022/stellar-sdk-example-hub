import { classifyDrillFailures } from '../../examples/compliance/drill-failure-classifier';
import { createDrillFixtureWorkspace } from '../../examples/compliance/drill-fixtures/fixtures';
import { runRecoveryDrill } from '../../examples/compliance/drill-orchestrator';
import { createRemediationFromClassification } from '../../examples/compliance/drill-remediation-tracker';
import { getDrillScenarioById } from '../../examples/compliance/drill-scenario-library';
import { validateExerciseCompletion } from '../../examples/compliance/exercise-completion-validator';
import {
  buildGovernanceComplianceReport,
  formatGovernanceReportJson,
  formatGovernanceReportText,
} from '../../examples/compliance/exercise-governance-report';
import { createGovernanceFixtures } from '../../examples/compliance/governance-fixtures/fixtures';

describe('ISSUE-550 Completion Validator & Governance Report', () => {
  test('distinguishes verified compliant exercises from executed-incomplete runs', () => {
    const fx = createGovernanceFixtures();
    try {
      const report = buildGovernanceComplianceReport({
        reportId: 'gov-test-1',
        generatedAt: fx.asOfIso,
        policies: [fx.policy],
        exercises: fx.exercises,
        schedules: fx.schedules,
        approvals: fx.approvals,
        completions: fx.completions,
        exceptions: fx.exceptions,
      });

      const verified = report.completionVerifications.find(
        (v) => v.exerciseId === 'ex-q4-verified',
      );
      expect(verified?.executed).toBe(true);
      expect(verified?.verifiedCompliant).toBe(true);
      expect(verified?.status).toBe('verified_compliant');

      const incomplete = report.completionVerifications.find(
        (v) => v.exerciseId === 'ex-q4-incomplete',
      );
      expect(incomplete?.executed).toBe(true);
      expect(incomplete?.verifiedCompliant).toBe(false);
      expect(incomplete?.status).not.toBe('verified_compliant');
      expect(incomplete?.missingParticipantRoles.length).toBeGreaterThan(0);

      expect(report.overdueExercises.map((o) => o.exerciseId)).toContain('ex-q3-overdue');
      expect(report.expiredExceptionIds).toContain('exc-q3-001');
      expect(formatGovernanceReportText(report)).toContain('Stellar protocol capability');
      expect(JSON.parse(formatGovernanceReportJson(report)).reportId).toBe('gov-test-1');
    } finally {
      fx.cleanup();
    }
  });

  test('flags missing remediation references on failed exercises and accepts linked ISSUE-549 record', () => {
    const fx = createGovernanceFixtures();
    const ws = createDrillFixtureWorkspace('gov-fail-cmp-');
    try {
      const failedDrill = runRecoveryDrill({
        drillId: 'drill-gov-rto-fail',
        scenario: getDrillScenarioById('scenario-rto-overrun')!,
        backupId: ws.backupId,
        backupDir: ws.validBackupDir,
        sourceDir: ws.sourceDir,
        destinationDir: ws.destinationDir,
        checkpointDir: ws.checkpointDir,
        inventory: ws.datasets,
        storageLocations: ws.storageLocations,
        authorizedBy: 'alice',
        authorizationTicket: 'CHG-99',
        startedAt: ws.drillStartedAt,
      });
      const cls = classifyDrillFailures(failedDrill)[0];
      const rem = createRemediationFromClassification({
        remediationId: 'rem-gov-1',
        title: 'Resolve RTO overrun',
        owner: 'bob',
        targetCompletionDate: '2026-12-31T00:00:00.000Z',
        createdAt: fx.asOfIso,
        classification: cls,
      });

      const ex = fx.exercises[0];
      const noRem = validateExerciseCompletion(
        ex,
        fx.policy,
        {
          completionId: 'cmp-fail-1',
          scheduleId: 'sch-fail',
          exerciseId: ex.exerciseId,
          executedAt: failedDrill.completedAt,
          executionStatus: 'failed',
          drillResult: failedDrill,
          participants: [],
          evidenceReferences: [],
          documentedFindings: [],
          remediationRecords: [],
          remediationIds: [],
          submittedBy: 'bob',
        },
        { verifiedAt: fx.asOfIso },
      );
      expect(noRem.remediationLinked).toBe(false);
      expect(noRem.findings.some((f) => f.code === 'missing_remediation_reference')).toBe(true);

      const withRem = validateExerciseCompletion(
        ex,
        fx.policy,
        {
          completionId: 'cmp-fail-2',
          scheduleId: 'sch-fail',
          exerciseId: ex.exerciseId,
          executedAt: failedDrill.completedAt,
          executionStatus: 'failed',
          drillResult: failedDrill,
          participants: [],
          evidenceReferences: [],
          documentedFindings: ['RTO breached due to simulated delay.'],
          remediationRecords: [rem],
          remediationIds: [rem.remediationId],
          submittedBy: 'bob',
        },
        { verifiedAt: fx.asOfIso },
      );
      expect(withRem.remediationLinked).toBe(true);
      expect(withRem.verifiedCompliant).toBe(false);
    } finally {
      ws.cleanup();
      fx.cleanup();
    }
  });
});