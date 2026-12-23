/**
 * Runnable offline demo for ISSUE-550: demonstrates policy validation, quarterly
 * scheduling, overdue detection, approval enforcement (including rejection of
 * unapproved execution), completion verification, exceptions, and reporting.
 *
 * Run: npx ts-node examples/compliance/recovery-exercise-governance.ts
 */
import {
  ApprovalRequiredError,
  assertExerciseApprovedForExecution,
} from './exercise-approval';
import {
  buildGovernanceComplianceReport,
  formatGovernanceReportText,
} from './exercise-governance-report';
import { validateExercisePolicy } from './exercise-policy';
import { createGovernanceFixtures } from './governance-fixtures/fixtures';

export function runRecoveryExerciseGovernanceDemo(): string {
  const fx = createGovernanceFixtures();
  try {
    const policyCheck = validateExercisePolicy(fx.policy);
    const overdueExercise = fx.exercises.find((e) => e.exerciseId === 'ex-q3-overdue')!;
    const overdueSchedule = fx.schedules.find((s) => s.exerciseId === 'ex-q3-overdue')!;

    let blockedMessage = '';
    try {
      assertExerciseApprovedForExecution(
        overdueExercise,
        fx.policy,
        fx.approvals,
        overdueSchedule.scheduleId,
      );
    } catch (err) {
      if (err instanceof ApprovalRequiredError) {
        blockedMessage = `Approval gate correctly blocked "${overdueSchedule.scheduleId}": ${err.message}`;
      } else {
        throw err;
      }
    }

    const report = buildGovernanceComplianceReport({
      reportId: 'gov-rpt-2026-q4',
      generatedAt: fx.asOfIso,
      policies: [fx.policy],
      exercises: fx.exercises,
      schedules: fx.schedules,
      approvals: fx.approvals,
      completions: fx.completions,
      exceptions: fx.exceptions,
    });

    return [
      `Policy Validation: ${policyCheck.policyId} valid=${policyCheck.valid}`,
      blockedMessage,
      '',
      formatGovernanceReportText(report),
    ].join('\n');
  } finally {
    fx.cleanup();
  }
}

if (require.main === module) {
  console.log(runRecoveryExerciseGovernanceDemo());
}