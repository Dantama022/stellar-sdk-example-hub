/**
 * Deterministic offline governance fixtures covering upcoming, overdue, approved,
 * unassigned, executed-incomplete, exception-deferred, and verified-compliant
 * recovery exercises (ISSUE-550).
 */
import * as path from 'path';
import { buildDefaultDrPolicy } from '../dr-readiness-evaluator';
import { evaluateRpoRto } from '../dr-rpo-rto-evaluator';
import { createDrillFixtureWorkspace } from '../drill-fixtures/fixtures';
import { runRecoveryDrill } from '../drill-orchestrator';
import { getDrillScenarioById } from '../drill-scenario-library';
import { recordApprovalDecision } from '../exercise-approval';
import { createApprovedScheduleException } from '../exercise-exception-manager';
import {
  ApprovalRecord,
  ExerciseCompletionRecord,
  ExerciseDefinition,
  ExercisePolicy,
  ScheduleExceptionRecord,
  ScheduledExercise,
} from '../exercise-governance-types';
import {
  buildDefaultExercisePolicy,
  createExerciseDefinition,
} from '../exercise-policy';
import { generateExerciseSchedule } from '../exercise-scheduler';
import { verifyBackupBundle } from '../backup-integrity-verifier';
import { loadBackupBundleManifest } from '../backup-creator';

export interface GovernanceFixtureBundle {
  asOfIso: string;
  policy: ExercisePolicy;
  exercises: ExerciseDefinition[];
  schedules: ScheduledExercise[];
  approvals: ApprovalRecord[];
  completions: ExerciseCompletionRecord[];
  exceptions: ScheduleExceptionRecord[];
  cleanup: () => void;
}

export function createGovernanceFixtures(): GovernanceFixtureBundle {
  const ws = createDrillFixtureWorkspace('stellar-gov-fixture-');
  const asOfIso = '2026-12-22T12:30:00.000Z';
  const drPolicy = buildDefaultDrPolicy();

  const policy = buildDefaultExercisePolicy({
    effectiveFrom: '2026-01-15T09:00:00.000Z',
    timezone: 'UTC',
    requiredDatasetIds: ws.datasets.map((d) => d.datasetId),
    drPolicyRef: {
      policyId: drPolicy.policyId,
      policyVersion: drPolicy.policyVersion,
      tiers: drPolicy.tiers,
    },
  });

  const exVerified = createExerciseDefinition({
    exerciseId: 'ex-q4-verified',
    title: 'Q4 Full Compliance Restore Exercise',
    scenarioId: 'scenario-full-restore-happy',
    scopeDescription: 'Quarterly full dataset restore and lifecycle verification.',
    tier: 'critical',
    policy,
    drPolicy,
    owner: {
      ownerId: 'owner-eve',
      name: 'Eve Platform',
      role: 'platform_engineer',
      contact: 'eve@example.internal',
    },
    assignedBy: 'governance-admin',
    assignedAt: '2026-09-01T09:00:00.000Z',
  });

  const exOverdue = createExerciseDefinition({
    exerciseId: 'ex-q3-overdue',
    title: 'Q3 Deferred Restore Exercise',
    scenarioId: 'scenario-full-restore-happy',
    scopeDescription: 'Quarterly restore exercise awaiting overdue completion.',
    tier: 'critical',
    policy,
    drPolicy,
    owner: null,
  });

  const exIncomplete = createExerciseDefinition({
    exerciseId: 'ex-q4-incomplete',
    title: 'Q4 Selective Lifecycle Exercise (Incomplete Evidence)',
    scenarioId: 'scenario-selected-lifecycle-restore',
    scopeDescription: 'Selective dataset restore missing participant acknowledgement.',
    tier: 'high',
    policy,
    drPolicy,
    owner: {
      ownerId: 'owner-frank',
      name: 'Frank Ops',
      role: 'platform_engineer',
      contact: 'frank@example.internal',
    },
  });

  const schVerified = generateExerciseSchedule(exVerified, policy, {
    startAt: '2026-12-22T12:00:00.000Z',
    occurrences: 2,
    windowDurationHours: 2,
  });
  const schOverdue = generateExerciseSchedule(exOverdue, policy, {
    startAt: '2026-09-15T10:00:00.000Z',
    occurrences: 1,
    windowDurationHours: 2,
  });
  const schIncomplete = generateExerciseSchedule(exIncomplete, policy, {
    startAt: '2026-12-22T10:00:00.000Z',
    occurrences: 1,
    windowDurationHours: 2,
  });

  // Record full dual-role approval for schVerified[0] and schIncomplete[0].
  let approvals: ApprovalRecord[] = [];
  approvals = recordApprovalDecision(approvals, {
    approvalId: 'apr-001',
    scheduleId: schVerified[0].scheduleId,
    exerciseId: exVerified.exerciseId,
    approverId: 'lead-alice',
    approverName: 'Alice DR',
    role: 'dr_lead',
    decision: 'approved',
    decidedAt: '2026-12-20T10:00:00.000Z',
    rationale: 'Sandbox isolation and backup freshness verified.',
    ticketRef: 'CHG-2026-550',
  });
  approvals = recordApprovalDecision(approvals, {
    approvalId: 'apr-002',
    scheduleId: schVerified[0].scheduleId,
    exerciseId: exVerified.exerciseId,
    approverId: 'comp-carol',
    approverName: 'Carol Compliance',
    role: 'compliance_lead',
    decision: 'approved',
    decidedAt: '2026-12-20T11:00:00.000Z',
    rationale: 'Scope covers all mandatory compliance datasets.',
    ticketRef: 'CHG-2026-550',
  });

  // Run real ISSUE-548 drill & ISSUE-547 RPO/RTO assessment for exVerified.
  const drillResult = runRecoveryDrill({
    drillId: 'drill-gov-verified-001',
    scenario: getDrillScenarioById('scenario-full-restore-happy')!,
    backupId: ws.backupId,
    backupDir: ws.validBackupDir,
    sourceDir: ws.sourceDir,
    destinationDir: path.join(ws.root, 'gov-restore-verified'),
    checkpointDir: ws.checkpointDir,
    inventory: ws.datasets,
    storageLocations: ws.storageLocations,
    authorizedBy: 'lead-alice',
    authorizationTicket: 'CHG-2026-550',
    startedAt: ws.drillStartedAt,
  });

  const bundle = loadBackupBundleManifest(ws.validBackupDir);
  const verification = verifyBackupBundle(ws.validBackupDir, drillResult.completedAt);
  const rpoRtoAssessment = evaluateRpoRto(
    ws.datasets,
    [{ bundle, verification, backupDir: ws.validBackupDir }],
    drillResult.measuredTiming ? [drillResult.measuredTiming] : [],
    drillResult.completedAt,
    drPolicy,
  );

  // Incomplete run for exIncomplete (executed but lacking participant ack and RPO/RTO evidence).
  const incompleteDrill = runRecoveryDrill({
    drillId: 'drill-gov-inc-001',
    scenario: getDrillScenarioById('scenario-selected-lifecycle-restore')!,
    backupId: ws.backupId,
    backupDir: ws.validBackupDir,
    sourceDir: ws.sourceDir,
    destinationDir: path.join(ws.root, 'gov-restore-inc'),
    checkpointDir: ws.checkpointDir,
    inventory: ws.datasets,
    storageLocations: ws.storageLocations,
    authorizedBy: 'lead-alice',
    authorizationTicket: 'CHG-2026-551',
    startedAt: ws.drillStartedAt,
  });

  const completions: ExerciseCompletionRecord[] = [
    {
      completionId: 'cmp-q4-verified',
      scheduleId: schVerified[0].scheduleId,
      exerciseId: exVerified.exerciseId,
      executedAt: drillResult.completedAt,
      executionStatus: 'completed',
      drillResult,
      rpoRtoAssessment,
      participants: [
        {
          participantId: 'lead-alice',
          name: 'Alice DR',
          role: 'dr_lead',
          acknowledged: true,
          acknowledgedAt: '2026-12-22T12:25:00.000Z',
        },
        {
          participantId: 'owner-eve',
          name: 'Eve Platform',
          role: 'platform_engineer',
          acknowledged: true,
          acknowledgedAt: '2026-12-22T12:26:00.000Z',
        },
      ],
      evidenceReferences: [
        {
          evidenceId: 'ev-run-1',
          kind: 'drill_execution_record',
          ref: 'local://drills/drill-gov-verified-001.json',
          submittedAt: '2026-12-22T12:27:00.000Z',
          submittedBy: 'owner-eve',
        },
      ],
      documentedFindings: [],
      remediationRecords: [],
      remediationIds: [],
      submittedBy: 'owner-eve',
    },
    {
      completionId: 'cmp-q4-incomplete',
      scheduleId: schIncomplete[0].scheduleId,
      exerciseId: exIncomplete.exerciseId,
      executedAt: incompleteDrill.completedAt,
      executionStatus: 'completed',
      drillResult: incompleteDrill,
      participants: [],
      evidenceReferences: [],
      documentedFindings: [],
      remediationRecords: [],
      remediationIds: [],
      submittedBy: 'owner-frank',
    },
  ];

  // Expired exception on schOverdue[0] so original due date is restored and flagged overdue.
  const { record: expiredExc } = createApprovedScheduleException(
    schOverdue[0],
    policy,
    [],
    {
      exceptionId: 'exc-q3-001',
      reason: 'Delayed awaiting staging environment maintenance window.',
      requestedBy: 'owner-frank',
      requestedAt: '2026-09-14T12:00:00.000Z',
      approvedBy: 'comp-carol',
      approvedAt: '2026-09-14T15:00:00.000Z',
      extendedDueAt: '2026-09-30T12:00:00.000Z',
      expiresAt: '2026-10-05T12:00:00.000Z',
    },
  );

  return {
    asOfIso,
    policy,
    exercises: [exVerified, exOverdue, exIncomplete],
    schedules: [...schVerified, ...schOverdue, ...schIncomplete],
    approvals,
    completions,
    exceptions: [expiredExc],
    cleanup: ws.cleanup,
  };
}