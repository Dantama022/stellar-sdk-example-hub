/**
 * Recovery drill orchestrator with safety gating, deterministic phase progression,
 * non-destructive fault injection, checkpoint persistence, and safe resumption (ISSUE-548).
 */
import * as fs from 'fs';
import * as path from 'path';
import { loadBackupBundleManifest } from './backup-creator';
import { verifyBackupBundle } from './backup-integrity-verifier';
import {
  BackupBundleManifest,
  BackupBundleVerificationResult,
  RecoveryPlan,
  RecoveryValidationResult,
  RestorationExecutionRecord,
  datasetFileName,
} from './backup-recovery-types';
import { restoreDatasets } from './dataset-restorer';
import {
  buildDefaultDrPolicy,
  evaluateDisasterRecoveryReadiness,
} from './dr-readiness-evaluator';
import {
  DisasterRecoveryReadinessReport,
  MeasuredRecoveryTiming,
  durationSecondsBetween,
  timingFromRestorationExecution,
} from './dr-readiness-types';
import {
  deleteDrillCheckpoint,
  loadDrillCheckpoint,
  saveDrillCheckpoint,
} from './drill-checkpoint-store';
import { evaluateDrillSafety, isSafeCleanupTarget } from './drill-safety-guard';
import {
  DRILL_DISCLAIMER,
  DRILL_PHASE_ORDER,
  DrillCheckpoint,
  DrillExecutionRequest,
  DrillExecutionResult,
  DrillIssue,
  DrillPhase,
  DrillResumeOptions,
  DrillSafetyEvaluation,
  DrillSafetyPolicy,
  DrillStatus,
  DrillStepRecord,
  addSecondsIso,
  buildDefaultSafetyPolicy,
} from './drill-types';
import { planRecovery } from './recovery-planner';
import { validateRestoredDatasets } from './recovery-validator';

interface ExecutionState {
  drillId: string;
  scenario: DrillExecutionRequest['scenario'];
  backupId: string;
  backupDir: string;
  effectiveBackupDir: string;
  scratchBackupDir: string | null;
  sourceDir?: string;
  destinationDir: string;
  checkpointDir: string;
  inventory: DrillExecutionRequest['inventory'];
  storageLocations: DrillExecutionRequest['storageLocations'];
  policy: ReturnType<typeof buildDefaultDrPolicy>;
  safetyPolicy: DrillSafetyPolicy;
  authorizedBy?: string;
  authorizationTicket?: string;
  startedAt: string;
  cursorAt: string;
  stepDurationSeconds: number;
  abortBeforePhase?: DrillPhase;
  preserveCheckpointsOnSuccess: boolean;
  isResuming: boolean;
  completedPhases: DrillPhase[];
  steps: DrillStepRecord[];
  issues: DrillIssue[];
  safetyEvaluation?: DrillSafetyEvaluation;
  bundle?: BackupBundleManifest;
  verification?: BackupBundleVerificationResult;
  recoveryPlan?: RecoveryPlan;
  restorationExecution?: RestorationExecutionRecord;
  validationResult?: RecoveryValidationResult;
  measuredTiming?: MeasuredRecoveryTiming;
  readinessReport?: DisasterRecoveryReadinessReport;
  checkpointPath: string | null;
  cleanupPerformed: boolean;
}

function mergeSafetyPolicy(override?: Partial<DrillSafetyPolicy>): DrillSafetyPolicy {
  const base = buildDefaultSafetyPolicy();
  return {
    ...base,
    ...override,
    forbiddenPaths: [...(override?.forbiddenPaths ?? base.forbiddenPaths)],
  };
}

function createTamperedScratchClone(
  sourceBackupDir: string,
  checkpointDir: string,
  drillId: string,
  targetDatasetId: string,
): string {
  const safeId = drillId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const scratchDir = path.join(path.resolve(checkpointDir), `${safeId}-scratch-backup`);
  if (fs.existsSync(scratchDir)) {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
  fs.cpSync(path.resolve(sourceBackupDir), scratchDir, { recursive: true });

  const candidateFile = path.join(scratchDir, 'datasets', datasetFileName(targetDatasetId));
  const datasetsDir = path.join(scratchDir, 'datasets');
  let targetFile = candidateFile;
  if (!fs.existsSync(targetFile) && fs.existsSync(datasetsDir)) {
    const first = fs
      .readdirSync(datasetsDir)
      .filter((f) => f.endsWith('.json'))
      .sort((a, b) => a.localeCompare(b))[0];
    if (first) {
      targetFile = path.join(datasetsDir, first);
    }
  }

  if (fs.existsSync(targetFile)) {
    const parsed = JSON.parse(fs.readFileSync(targetFile, 'utf8')) as Record<string, unknown>;
    parsed.metadata = {
      ...(parsed.metadata as Record<string, unknown> | undefined),
      drillTamperMarker: `mutated-by-${drillId}`,
    };
    fs.writeFileSync(targetFile, JSON.stringify(parsed, null, 2), 'utf8');
  }
  return scratchDir;
}

function saveProgress(
  state: ExecutionState,
  lastCompletedPhase: DrillPhase,
  nextPhase: DrillPhase | null,
  pauseReason?: string,
): void {
  const saved = saveDrillCheckpoint(state.checkpointDir, {
    checkpointVersion: '1.0.0',
    drillId: state.drillId,
    scenarioId: state.scenario.scenarioId,
    backupId: state.backupId,
    backupDir: state.backupDir,
    destinationDir: state.destinationDir,
    completedPhases: [...state.completedPhases],
    lastCompletedPhase,
    nextPhase,
    lastTimestamp: state.cursorAt,
    steps: state.steps.map((s) => ({ ...s, artifacts: [...s.artifacts] })),
    safetyEvaluation: state.safetyEvaluation,
    verification: state.verification,
    recoveryPlan: state.recoveryPlan,
    restorationExecution: state.restorationExecution,
    validationResult: state.validationResult,
    measuredTiming: state.measuredTiming,
    readinessReport: state.readinessReport,
    pauseReason,
    savedAt: state.cursorAt,
  });
  state.checkpointPath = saved.filePath;
}

function appendBlockedSteps(state: ExecutionState, fromPhaseIndex: number, reason: string): void {
  for (let i = fromPhaseIndex; i < DRILL_PHASE_ORDER.length; i += 1) {
    const phase = DRILL_PHASE_ORDER[i];
    if (phase === 'cleanup') {
      continue;
    }
    state.steps.push({
      phase,
      order: i + 1,
      status: 'blocked',
      startedAt: state.cursorAt,
      completedAt: state.cursorAt,
      durationSeconds: 0,
      message: reason,
      resumedFromCheckpoint: state.isResuming,
      artifacts: [],
    });
  }
}

function executeCleanup(state: ExecutionState): void {
  const start = state.cursorAt;
  const end = addSecondsIso(start, 1);
  state.cursorAt = end;
  const artifacts: string[] = [];
  const protectedDirs = [
    state.backupDir,
    state.checkpointDir,
    ...(state.sourceDir ? [state.sourceDir] : []),
  ];

  if (state.scratchBackupDir && fs.existsSync(state.scratchBackupDir)) {
    if (isSafeCleanupTarget(state.scratchBackupDir, [state.backupDir, ...(state.sourceDir ? [state.sourceDir] : [])])) {
      fs.rmSync(state.scratchBackupDir, { recursive: true, force: true });
      artifacts.push(`removed-scratch:${state.scratchBackupDir}`);
    }
  }

  let removedDest = false;
  if (state.safetyPolicy.cleanupDestinationAfterDrill && fs.existsSync(state.destinationDir)) {
    if (isSafeCleanupTarget(state.destinationDir, protectedDirs)) {
      fs.rmSync(state.destinationDir, { recursive: true, force: true });
      removedDest = true;
      artifacts.push(`removed-dest:${state.destinationDir}`);
    } else {
      state.issues.push({
        code: 'cleanup_skipped_unsafe_path',
        phase: 'cleanup',
        severity: 'warning',
        message: `Skipped deleting "${state.destinationDir}" because it overlaps a protected directory.`,
      });
    }
  }

  state.cleanupPerformed = removedDest || artifacts.length > 0;
  state.completedPhases.push('cleanup');
  state.steps.push({
    phase: 'cleanup',
    order: DRILL_PHASE_ORDER.indexOf('cleanup') + 1,
    status: 'succeeded',
    startedAt: start,
    completedAt: end,
    durationSeconds: 1,
    message: removedDest
      ? 'Cleaned up isolated drill destination and scratch artifacts.'
      : 'Cleanup completed without removing destination directory.',
    resumedFromCheckpoint: state.isResuming,
    artifacts,
  });
}

function finalizeResult(state: ExecutionState, status: DrillStatus): DrillExecutionResult {
  const totalDurationSeconds = Math.max(
    0,
    durationSecondsBetween(state.startedAt, state.cursorAt),
  );
  const expectedCodes = state.scenario.expectedFailureCodes ?? [];
  const actualCodes = new Set(state.issues.map((i) => i.code));
  const codesMatched = expectedCodes.every((code) => actualCodes.has(code));
  const matchedExpectation = status === state.scenario.expectedOutcome && codesMatched;

  const safetyEvaluation: DrillSafetyEvaluation = state.safetyEvaluation ?? {
    evaluatedAt: state.startedAt,
    safeToProceed: false,
    checks: [],
    blockingReasons: ['Safety evaluation did not complete.'],
  };

  const limitations = [
    'Drill ran entirely on local filesystem fixtures without live Stellar network calls.',
    'Scratch fault injection mutates temporary clones only; original backups remain untouched.',
  ];
  if (state.scenario.mode === 'dry_run') {
    limitations.push('Dry-run drills do not restore files or produce measured RTO timing.');
  }
  if (state.scenario.faultInjection) {
    limitations.push(
      `Fault injection active: ${state.scenario.faultInjection.point}` +
        (state.scenario.faultInjection.targetDatasetId
          ? ` (${state.scenario.faultInjection.targetDatasetId})`
          : ''),
    );
  }

  return {
    drillId: state.drillId,
    scenarioId: state.scenario.scenarioId,
    scenarioTitle: state.scenario.title,
    mode: state.scenario.mode,
    backupId: state.backupId,
    destinationDir: state.destinationDir,
    status,
    expectedOutcome: state.scenario.expectedOutcome,
    matchedExpectation,
    startedAt: state.startedAt,
    completedAt: state.cursorAt,
    totalDurationSeconds,
    resumedFromCheckpoint: state.isResuming,
    checkpointPath: state.checkpointPath,
    cleanupPerformed: state.cleanupPerformed,
    safetyEvaluation,
    steps: state.steps,
    issues: state.issues,
    verification: state.verification,
    recoveryPlan: state.recoveryPlan,
    restorationExecution: state.restorationExecution,
    validationResult: state.validationResult,
    measuredTiming: state.measuredTiming,
    readinessReport: state.readinessReport,
    limitations,
    disclaimer: DRILL_DISCLAIMER,
  };
}

function runPhases(state: ExecutionState): DrillExecutionResult {
  const stepSec = state.stepDurationSeconds;
  const completed = new Set<DrillPhase>(state.completedPhases);
  const fault = state.scenario.faultInjection;

  // Phase 1: preflight_safety
  if (!completed.has('preflight_safety')) {
    const start = state.cursorAt;
    const end = addSecondsIso(start, stepSec);
    state.cursorAt = end;
    const safety = evaluateDrillSafety({
      evaluatedAt: start,
      mode: state.scenario.mode,
      backupDir: state.backupDir,
      sourceDir: state.sourceDir,
      destinationDir: state.destinationDir,
      checkpointDir: state.checkpointDir,
      authorizedBy: state.authorizedBy,
      authorizationTicket: state.authorizationTicket,
      policy: state.safetyPolicy,
      isResuming: state.isResuming,
    });
    state.safetyEvaluation = safety;

    if (!safety.safeToProceed) {
      for (const reason of safety.blockingReasons) {
        state.issues.push({
          code: 'safety_guard_blocked',
          phase: 'preflight_safety',
          severity: 'critical',
          message: reason,
        });
      }
      state.steps.push({
        phase: 'preflight_safety',
        order: 1,
        status: 'failed',
        startedAt: start,
        completedAt: end,
        durationSeconds: stepSec,
        message: `Blocked by safety guard: ${safety.blockingReasons.join(' | ')}`,
        errorCode: 'safety_guard_blocked',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
      appendBlockedSteps(state, 1, 'Blocked because preflight safety checks failed.');
      state.steps.push({
        phase: 'cleanup',
        order: DRILL_PHASE_ORDER.length,
        status: 'skipped',
        startedAt: end,
        completedAt: end,
        durationSeconds: 0,
        message: 'Cleanup skipped because drill was blocked before modifying workspace.',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
      return finalizeResult(state, 'blocked_safety');
    }

    for (const check of safety.checks) {
      if (check.severity === 'warning') {
        state.issues.push({
          code: `safety_warning_${check.code}`,
          phase: 'preflight_safety',
          severity: 'warning',
          message: check.message,
        });
      }
    }

    state.completedPhases.push('preflight_safety');
    completed.add('preflight_safety');
    state.steps.push({
      phase: 'preflight_safety',
      order: 1,
      status: 'succeeded',
      startedAt: start,
      completedAt: end,
      durationSeconds: stepSec,
      message: 'All preflight safety isolation and authorization checks passed.',
      resumedFromCheckpoint: state.isResuming,
      artifacts: [],
    });
    saveProgress(state, 'preflight_safety', 'backup_verification');
  }

  // Phase 2: backup_verification
  if (!completed.has('backup_verification')) {
    if (state.abortBeforePhase === 'backup_verification') {
      saveProgress(state, 'preflight_safety', 'backup_verification', 'Aborted before backup_verification.');
      return finalizeResult(state, 'aborted');
    }
    const start = state.cursorAt;
    const end = addSecondsIso(start, stepSec);
    state.cursorAt = end;

    if (fault?.point === 'corrupt_backup_before_verify') {
      state.scratchBackupDir = createTamperedScratchClone(
        state.backupDir,
        state.checkpointDir,
        state.drillId,
        fault.targetDatasetId ?? 'ds-evidence',
      );
      state.effectiveBackupDir = state.scratchBackupDir;
    }

    const verification = verifyBackupBundle(state.effectiveBackupDir, end);
    state.verification = verification;

    if (!verification.recoverable) {
      for (const issue of verification.issues) {
        state.issues.push({
          code: issue.code,
          phase: 'backup_verification',
          severity: issue.severity === 'error' ? 'critical' : issue.severity,
          datasetId: issue.datasetId,
          message: issue.message,
        });
      }
      state.steps.push({
        phase: 'backup_verification',
        order: 2,
        status: 'failed',
        startedAt: start,
        completedAt: end,
        durationSeconds: stepSec,
        message: `Backup verification failed (${verification.overallStatus}).`,
        errorCode: verification.issues[0]?.code ?? 'verification_failed',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
      appendBlockedSteps(state, 2, 'Blocked because backup failed integrity verification.');
      executeCleanup(state);
      return finalizeResult(state, 'failed');
    }

    state.bundle = loadBackupBundleManifest(state.effectiveBackupDir);
    state.completedPhases.push('backup_verification');
    completed.add('backup_verification');
    state.steps.push({
      phase: 'backup_verification',
      order: 2,
      status: 'succeeded',
      startedAt: start,
      completedAt: end,
      durationSeconds: stepSec,
      message: `Verified backup "${verification.backupId}" (${verification.datasetResults.length} dataset(s)).`,
      resumedFromCheckpoint: state.isResuming,
      artifacts: [path.join(state.effectiveBackupDir, 'backup-manifest.json')],
    });
    saveProgress(state, 'backup_verification', 'recovery_planning');
  }

  if (!state.bundle && fs.existsSync(path.join(state.effectiveBackupDir, 'backup-manifest.json'))) {
    state.bundle = loadBackupBundleManifest(state.effectiveBackupDir);
  }

  // Phase 3: recovery_planning
  if (!completed.has('recovery_planning')) {
    if (state.abortBeforePhase === 'recovery_planning') {
      saveProgress(state, 'backup_verification', 'recovery_planning', 'Aborted before recovery_planning.');
      return finalizeResult(state, 'aborted');
    }
    const start = state.cursorAt;
    const end = addSecondsIso(start, stepSec);
    state.cursorAt = end;

    const recoveryPlan = planRecovery(state.bundle!, state.verification!, {
      recoveryId: `rec-${state.drillId}`,
      backupId: state.backupId,
      targetDatasetIds: state.scenario.targetDatasetIds,
      destinationDir: state.destinationDir,
      requestedAt: start,
      requestedBy: state.authorizedBy ?? 'drill-runner',
      dryRun: state.scenario.mode === 'dry_run',
      allowOverwriteDestination: state.safetyPolicy.allowOverwriteDestination || state.isResuming,
    });
    state.recoveryPlan = recoveryPlan;

    if (recoveryPlan.readinessStatus === 'blocked') {
      for (const issue of recoveryPlan.issues) {
        state.issues.push({
          code: issue.code,
          phase: 'recovery_planning',
          severity: issue.severity === 'error' ? 'critical' : issue.severity,
          datasetId: issue.datasetId,
          message: issue.message,
        });
      }
      state.steps.push({
        phase: 'recovery_planning',
        order: 3,
        status: 'failed',
        startedAt: start,
        completedAt: end,
        durationSeconds: stepSec,
        message: 'Recovery plan is blocked due to missing components or incompatibilities.',
        errorCode: recoveryPlan.issues[0]?.code ?? 'recovery_plan_blocked',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
      appendBlockedSteps(state, 3, 'Blocked because recovery plan cannot proceed.');
      executeCleanup(state);
      return finalizeResult(state, 'failed');
    }

    state.completedPhases.push('recovery_planning');
    completed.add('recovery_planning');
    state.steps.push({
      phase: 'recovery_planning',
      order: 3,
      status: 'succeeded',
      startedAt: start,
      completedAt: end,
      durationSeconds: stepSec,
      message: `Prepared recovery plan with ${recoveryPlan.steps.length} ordered step(s).`,
      resumedFromCheckpoint: state.isResuming,
      artifacts: [],
    });
    saveProgress(state, 'recovery_planning', 'controlled_restoration');
  }

  // Phase 4: controlled_restoration
  if (!completed.has('controlled_restoration')) {
    if (state.abortBeforePhase === 'controlled_restoration') {
      saveProgress(
        state,
        'recovery_planning',
        'controlled_restoration',
        'Aborted before controlled_restoration.',
      );
      return finalizeResult(state, 'aborted');
    }

    const start = state.cursorAt;
    const end = addSecondsIso(start, stepSec);
    state.cursorAt = end;

    if (state.scenario.mode === 'validation_only') {
      state.completedPhases.push('controlled_restoration');
      completed.add('controlled_restoration');
      state.steps.push({
        phase: 'controlled_restoration',
        order: 4,
        status: 'skipped',
        startedAt: start,
        completedAt: end,
        durationSeconds: 0,
        message: 'Skipped restoration step in validation_only mode.',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
    } else if (fault?.point === 'fail_before_restore') {
      state.issues.push({
        code: 'injected_restore_failure',
        phase: 'controlled_restoration',
        severity: 'critical',
        message: fault.description ?? 'Simulated failure before restoration started.',
      });
      state.steps.push({
        phase: 'controlled_restoration',
        order: 4,
        status: 'failed',
        startedAt: start,
        completedAt: end,
        durationSeconds: stepSec,
        message: 'Fault injection halted drill before restoration.',
        errorCode: 'injected_restore_failure',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
      appendBlockedSteps(state, 4, 'Blocked because restoration failed.');
      executeCleanup(state);
      return finalizeResult(state, 'failed');
    } else {
      // On resume, rebuild the plan with overwrite enabled so partial files from run 1
      // are rewritten and re-verified cleanly rather than skipped as conflicts.
      const effectivePlan = state.isResuming
        ? planRecovery(state.bundle!, state.verification!, {
            recoveryId: `rec-${state.drillId}`,
            backupId: state.backupId,
            targetDatasetIds: state.scenario.targetDatasetIds,
            destinationDir: state.destinationDir,
            requestedAt: start,
            requestedBy: state.authorizedBy ?? 'drill-runner',
            dryRun: false,
            allowOverwriteDestination: true,
          })
        : state.recoveryPlan!;

      const failAfterId =
        fault?.point === 'interrupt_after_dataset' ? fault.targetDatasetId : undefined;

      const execution = restoreDatasets(state.bundle!, effectivePlan, {
        backupDir: state.effectiveBackupDir,
        sourceDir: state.sourceDir,
        startedAt: start,
        completedAt: end,
        dryRun: state.scenario.mode === 'dry_run',
        failAfterDatasetId: failAfterId,
      });
      state.restorationExecution = execution;
      state.recoveryPlan = effectivePlan;

      if (failAfterId && execution.status === 'incomplete' && execution.blockedDatasetIds.length > 0) {
        state.steps.push({
          phase: 'controlled_restoration',
          order: 4,
          status: 'pending',
          startedAt: start,
          completedAt: end,
          durationSeconds: stepSec,
          message: `Drill paused after "${failAfterId}"; checkpoint saved for resumption.`,
          errorCode: 'interrupted_after_dataset',
          resumedFromCheckpoint: state.isResuming,
          artifacts: [state.destinationDir],
        });
        saveProgress(
          state,
          'recovery_planning',
          'controlled_restoration',
          `Interrupted after restoring "${failAfterId}".`,
        );
        return finalizeResult(state, 'paused_checkpoint');
      }

      if (execution.status === 'failed' || execution.status === 'halted_missing_dependency') {
        state.issues.push({
          code: `restore_${execution.status}`,
          phase: 'controlled_restoration',
          severity: 'critical',
          message: execution.warnings.join(' ') || `Restoration ended with status "${execution.status}".`,
        });
        state.steps.push({
          phase: 'controlled_restoration',
          order: 4,
          status: 'failed',
          startedAt: start,
          completedAt: end,
          durationSeconds: stepSec,
          message: `Restoration failed with status "${execution.status}".`,
          errorCode: `restore_${execution.status}`,
          resumedFromCheckpoint: state.isResuming,
          artifacts: [],
        });
        appendBlockedSteps(state, 4, 'Blocked because dataset restoration failed.');
        executeCleanup(state);
        return finalizeResult(state, 'failed');
      }

      state.completedPhases.push('controlled_restoration');
      completed.add('controlled_restoration');
      state.steps.push({
        phase: 'controlled_restoration',
        order: 4,
        status: 'succeeded',
        startedAt: start,
        completedAt: end,
        durationSeconds: stepSec,
        message:
          state.scenario.mode === 'dry_run'
            ? `Dry-run previewed ${execution.skippedDatasetIds.length} dataset step(s) without writing files.`
            : `Restored ${execution.restoredDatasetIds.length} dataset(s) with verified SHA-256 digests.`,
        resumedFromCheckpoint: state.isResuming,
        artifacts: state.scenario.mode === 'dry_run' ? [] : [state.destinationDir],
      });
      saveProgress(state, 'controlled_restoration', 'post_restore_validation');
    }
  }

  // Dry-run stops before post-restore validation and RTO measurement.
  if (state.scenario.mode === 'dry_run') {
    for (const phase of ['post_restore_validation', 'rto_measurement', 'readiness_recheck'] as DrillPhase[]) {
      state.completedPhases.push(phase);
      state.steps.push({
        phase,
        order: DRILL_PHASE_ORDER.indexOf(phase) + 1,
        status: 'skipped',
        startedAt: state.cursorAt,
        completedAt: state.cursorAt,
        durationSeconds: 0,
        message: 'Skipped in dry_run mode.',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
    }
    executeCleanup(state);
    if (!state.preserveCheckpointsOnSuccess) {
      deleteDrillCheckpoint(state.checkpointDir, state.drillId);
      state.checkpointPath = null;
    }
    const status: DrillStatus = state.issues.some((i) => i.severity === 'warning')
      ? 'passed_with_warnings'
      : 'passed';
    return finalizeResult(state, status);
  }

  // Phase 5: post_restore_validation
  if (!completed.has('post_restore_validation')) {
    if (
      state.abortBeforePhase === 'post_restore_validation' ||
      fault?.point === 'simulate_abort_before_validation'
    ) {
      saveProgress(
        state,
        'controlled_restoration',
        'post_restore_validation',
        'Aborted before post_restore_validation.',
      );
      return finalizeResult(state, 'aborted');
    }

    const start = state.cursorAt;
    const end = addSecondsIso(start, stepSec);
    state.cursorAt = end;

    // For selective restores, validate only the datasets included in the recovery plan.
    const plannedIds = new Set(state.recoveryPlan!.steps.map((s) => s.datasetId));
    const validationBundle: BackupBundleManifest = {
      ...state.bundle!,
      datasets: state.bundle!.datasets.filter((d) => plannedIds.has(d.sourceDatasetId)),
    };

    const validation = validateRestoredDatasets(validationBundle, state.destinationDir, {
      recoveryId: `rec-${state.drillId}`,
      validatedAt: end,
    });
    state.validationResult = validation;

    if (!validation.valid) {
      for (const f of validation.findings) {
        state.issues.push({
          code: f.code,
          phase: 'post_restore_validation',
          severity: f.severity === 'error' ? 'critical' : f.severity,
          datasetId: f.datasetId,
          message: f.message,
        });
      }
      state.steps.push({
        phase: 'post_restore_validation',
        order: 5,
        status: 'failed',
        startedAt: start,
        completedAt: end,
        durationSeconds: stepSec,
        message: `Post-restore validation failed with ${validation.findings.length} finding(s).`,
        errorCode: validation.findings[0]?.code ?? 'validation_failed',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
      appendBlockedSteps(state, 5, 'Blocked because post-restore validation failed.');
      executeCleanup(state);
      return finalizeResult(state, 'failed');
    }

    state.completedPhases.push('post_restore_validation');
    completed.add('post_restore_validation');
    state.steps.push({
      phase: 'post_restore_validation',
      order: 5,
      status: 'succeeded',
      startedAt: start,
      completedAt: end,
      durationSeconds: stepSec,
      message:
        `Validated ${validationBundle.datasets.length} restored dataset(s); ` +
        `${validation.lifecycleReconstructions.length} lifecycle history/histories verified.`,
      resumedFromCheckpoint: state.isResuming,
      artifacts: [],
    });
    saveProgress(state, 'post_restore_validation', 'rto_measurement');
  }

  // Phase 6: rto_measurement
  if (!completed.has('rto_measurement')) {
    const start = state.cursorAt;
    const end = addSecondsIso(start, 2);
    state.cursorAt = end;

    if (!state.restorationExecution) {
      state.completedPhases.push('rto_measurement');
      state.steps.push({
        phase: 'rto_measurement',
        order: 6,
        status: 'skipped',
        startedAt: start,
        completedAt: end,
        durationSeconds: 0,
        message: 'No restoration executed in this run; RTO timing skipped.',
        resumedFromCheckpoint: state.isResuming,
        artifacts: [],
      });
    } else {
      const baseTiming = timingFromRestorationExecution(
        `timing-${state.drillId}`,
        state.restorationExecution,
        state.validationResult,
      );
      const overrideSeconds =
        fault?.point === 'simulate_rto_overrun' ? fault.simulatedTotalRecoverySeconds : undefined;
      const timing: MeasuredRecoveryTiming =
        overrideSeconds !== undefined
          ? {
              ...baseTiming,
              restorationDurationSeconds: Math.max(0, overrideSeconds - baseTiming.validationDurationSeconds),
              totalRecoverySeconds: overrideSeconds,
              notes: 'Fault-injected RTO overrun duration for drill threshold verification.',
            }
          : baseTiming;

      state.measuredTiming = timing;
      const targetSeconds =
        state.scenario.rtoTargetSeconds ?? state.policy.tiers.critical.maxRtoSeconds;

      if (timing.totalRecoverySeconds > targetSeconds) {
        state.issues.push({
          code: 'rto_breached',
          phase: 'rto_measurement',
          severity: 'critical',
          message:
            `Measured recovery duration ${timing.totalRecoverySeconds}s exceeded drill RTO ` +
            `target ${targetSeconds}s.`,
        });
        state.completedPhases.push('rto_measurement');
        state.steps.push({
          phase: 'rto_measurement',
          order: 6,
          status: 'failed',
          startedAt: start,
          completedAt: end,
          durationSeconds: 2,
          message: `RTO breached (${timing.totalRecoverySeconds}s > ${targetSeconds}s).`,
          errorCode: 'rto_breached',
          resumedFromCheckpoint: state.isResuming,
          artifacts: [],
        });
      } else {
        state.completedPhases.push('rto_measurement');
        state.steps.push({
          phase: 'rto_measurement',
          order: 6,
          status: 'succeeded',
          startedAt: start,
          completedAt: end,
          durationSeconds: 2,
          message: `Recorded recovery duration ${timing.totalRecoverySeconds}s (target <= ${targetSeconds}s).`,
          resumedFromCheckpoint: state.isResuming,
          artifacts: [],
        });
      }
      saveProgress(state, 'rto_measurement', 'readiness_recheck');
    }
  }

  // Phase 7: readiness_recheck
  if (!completed.has('readiness_recheck')) {
    const start = state.cursorAt;
    const end = addSecondsIso(start, stepSec);
    state.cursorAt = end;

    const readiness = evaluateDisasterRecoveryReadiness({
      reportId: `dr-post-${state.drillId}`,
      evaluatedAt: end,
      inventory: state.inventory,
      backups: [
        {
          bundle: state.bundle!,
          verification: state.verification!,
          backupDir: state.backupDir,
        },
      ],
      storageLocations: state.storageLocations,
      recoveryTimings: state.measuredTiming ? [state.measuredTiming] : [],
      sourceDirs: state.sourceDir ? [state.sourceDir] : [],
      policy: state.policy,
    });
    state.readinessReport = readiness;

    if (readiness.overallStatus === 'not_ready') {
      state.issues.push({
        code: 'readiness_not_ready',
        phase: 'readiness_recheck',
        severity: 'error',
        message: `Post-drill DR readiness evaluated as not_ready (score ${readiness.score.totalScore}/${readiness.score.maxScore}).`,
      });
    } else if (readiness.overallStatus === 'degraded' || readiness.overallStatus === 'unverified') {
      state.issues.push({
        code: `readiness_${readiness.overallStatus}`,
        phase: 'readiness_recheck',
        severity: 'warning',
        message: `Post-drill DR readiness evaluated as ${readiness.overallStatus} (score ${readiness.score.totalScore}/${readiness.score.maxScore}).`,
      });
    }

    state.completedPhases.push('readiness_recheck');
    state.steps.push({
      phase: 'readiness_recheck',
      order: 7,
      status: readiness.overallStatus === 'not_ready' ? 'failed' : 'succeeded',
      startedAt: start,
      completedAt: end,
      durationSeconds: stepSec,
      message: `Post-drill DR readiness: ${readiness.overallStatus} (${readiness.score.totalScore}/${readiness.score.maxScore}).`,
      errorCode: readiness.overallStatus === 'not_ready' ? 'readiness_not_ready' : undefined,
      resumedFromCheckpoint: state.isResuming,
      artifacts: [],
    });
    saveProgress(state, 'readiness_recheck', 'cleanup');
  }

  // Phase 8: cleanup
  executeCleanup(state);

  const hasErrorOrCritical = state.issues.some(
    (i) => i.severity === 'critical' || i.severity === 'error',
  );
  const hasWarning = state.issues.some((i) => i.severity === 'warning');
  const status: DrillStatus = hasErrorOrCritical
    ? 'failed'
    : hasWarning
      ? 'passed_with_warnings'
      : 'passed';

  if (status !== 'failed' && !state.preserveCheckpointsOnSuccess) {
    deleteDrillCheckpoint(state.checkpointDir, state.drillId);
    state.checkpointPath = null;
  }

  return finalizeResult(state, status);
}

/** Runs a new recovery drill against an isolated sandbox directory. */
export function runRecoveryDrill(request: DrillExecutionRequest): DrillExecutionResult {
  const state: ExecutionState = {
    drillId: request.drillId,
    scenario: request.scenario,
    backupId: request.backupId,
    backupDir: path.resolve(request.backupDir),
    effectiveBackupDir: path.resolve(request.backupDir),
    scratchBackupDir: null,
    sourceDir: request.sourceDir ? path.resolve(request.sourceDir) : undefined,
    destinationDir: path.resolve(request.destinationDir),
    checkpointDir: path.resolve(request.checkpointDir),
    inventory: request.inventory,
    storageLocations: request.storageLocations,
    policy: request.policy ?? buildDefaultDrPolicy(),
    safetyPolicy: mergeSafetyPolicy(request.safetyPolicy),
    authorizedBy: request.authorizedBy,
    authorizationTicket: request.authorizationTicket,
    startedAt: request.startedAt,
    cursorAt: request.startedAt,
    stepDurationSeconds: request.stepDurationSeconds ?? 5,
    abortBeforePhase: request.abortBeforePhase,
    preserveCheckpointsOnSuccess: request.preserveCheckpointsOnSuccess ?? false,
    isResuming: false,
    completedPhases: [],
    steps: [],
    issues: [],
    checkpointPath: null,
    cleanupPerformed: false,
  };

  return runPhases(state);
}

/**
 * Resumes a previously paused or aborted recovery drill from its verified checkpoint.
 * Throws if no checkpoint exists or if checkpoint integrity verification fails.
 */
export function resumeRecoveryDrill(
  checkpointDir: string,
  drillId: string,
  options: DrillResumeOptions,
): DrillExecutionResult {
  const checkpoint: DrillCheckpoint | null = loadDrillCheckpoint(checkpointDir, drillId);
  if (!checkpoint) {
    throw new Error(`No checkpoint found for drill "${drillId}" in "${checkpointDir}".`);
  }

  const safetyPolicy = mergeSafetyPolicy(options.safetyPolicy);
  const effectiveScenario =
    options.clearFaultInjection === false
      ? options.scenario
      : { ...options.scenario, faultInjection: undefined };

  // Re-verify safety controls before resuming.
  const safety = evaluateDrillSafety({
    evaluatedAt: options.resumedAt,
    mode: effectiveScenario.mode,
    backupDir: options.backupDir ?? checkpoint.backupDir,
    sourceDir: options.sourceDir,
    destinationDir: checkpoint.destinationDir,
    checkpointDir,
    authorizedBy: options.authorizedBy,
    authorizationTicket: options.authorizationTicket,
    policy: safetyPolicy,
    isResuming: true,
  });

  const state: ExecutionState = {
    drillId: checkpoint.drillId,
    scenario: effectiveScenario,
    backupId: checkpoint.backupId,
    backupDir: path.resolve(options.backupDir ?? checkpoint.backupDir),
    effectiveBackupDir: path.resolve(options.backupDir ?? checkpoint.backupDir),
    scratchBackupDir: null,
    sourceDir: options.sourceDir ? path.resolve(options.sourceDir) : undefined,
    destinationDir: path.resolve(checkpoint.destinationDir),
    checkpointDir: path.resolve(checkpointDir),
    inventory: options.inventory,
    storageLocations: options.storageLocations,
    policy: options.policy ?? buildDefaultDrPolicy(),
    safetyPolicy,
    authorizedBy: options.authorizedBy,
    authorizationTicket: options.authorizationTicket,
    startedAt: checkpoint.steps[0]?.startedAt ?? options.resumedAt,
    cursorAt: options.resumedAt,
    stepDurationSeconds: options.stepDurationSeconds ?? 5,
    preserveCheckpointsOnSuccess: options.preserveCheckpointsOnSuccess ?? false,
    isResuming: true,
    completedPhases: [...checkpoint.completedPhases],
    steps: checkpoint.steps
      .filter((s) => s.status === 'succeeded' || s.status === 'skipped')
      .map((s) => ({ ...s, artifacts: [...s.artifacts] })),
    issues: [],
    safetyEvaluation: safety,
    verification: checkpoint.verification,
    recoveryPlan: checkpoint.recoveryPlan,
    restorationExecution: checkpoint.restorationExecution,
    validationResult: checkpoint.validationResult,
    measuredTiming: checkpoint.measuredTiming,
    readinessReport: checkpoint.readinessReport,
    checkpointPath: null,
    cleanupPerformed: false,
  };

  if (!safety.safeToProceed) {
    for (const reason of safety.blockingReasons) {
      state.issues.push({
        code: 'safety_guard_blocked',
        phase: 'preflight_safety',
        severity: 'critical',
        message: reason,
      });
    }
    return finalizeResult(state, 'blocked_safety');
  }

  return runPhases(state);
}