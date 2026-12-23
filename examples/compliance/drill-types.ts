/**
 * Shared models, safety contracts, checkpoint schemas, and deterministic clock
 * utilities for compliance recovery drill orchestration (ISSUE-548).
 *
 * Application-level drill workflow operating strictly on isolated local
 * sandboxes; does not modify production data or Stellar ledger state.
 */
import { computeEvidenceDigest } from '../compliance-evidence-provenance/evidence-fingerprint';
import {
  BackupBundleVerificationResult,
  ComplianceDataset,
  IssueSeverity,
  RecoveryPlan,
  RecoveryValidationResult,
  RestorationExecutionRecord,
  normalizeForDigest,
} from './backup-recovery-types';
import {
  DisasterRecoveryReadinessReport,
  DrReadinessPolicy,
  MeasuredRecoveryTiming,
  StorageLocationRecord,
  parseTimestampMs,
} from './dr-readiness-types';

export const DRILL_DISCLAIMER =
  'Application-level local recovery drill only. Passing a sandbox drill verifies local ' +
  'backup recovery procedures and does not prove cloud failover or Stellar ledger recovery.';

export type DrillMode = 'full_execution' | 'dry_run' | 'validation_only';

export type DrillPhase =
  | 'preflight_safety'
  | 'backup_verification'
  | 'recovery_planning'
  | 'controlled_restoration'
  | 'post_restore_validation'
  | 'rto_measurement'
  | 'readiness_recheck'
  | 'cleanup';

export const DRILL_PHASE_ORDER: readonly DrillPhase[] = [
  'preflight_safety',
  'backup_verification',
  'recovery_planning',
  'controlled_restoration',
  'post_restore_validation',
  'rto_measurement',
  'readiness_recheck',
  'cleanup',
];

export type DrillStatus =
  | 'pending'
  | 'running'
  | 'paused_checkpoint'
  | 'passed'
  | 'passed_with_warnings'
  | 'failed'
  | 'blocked_safety'
  | 'aborted';

export type DrillStepStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'blocked';

export type DrillFaultInjectionPoint =
  | 'fail_before_restore'
  | 'interrupt_after_dataset'
  | 'corrupt_backup_before_verify'
  | 'simulate_rto_overrun'
  | 'simulate_abort_before_validation';

export interface DrillFaultConfig {
  point: DrillFaultInjectionPoint;
  targetDatasetId?: string;
  simulatedTotalRecoverySeconds?: number;
  description?: string;
}

export interface DrillSafetyPolicy {
  allowOverwriteDestination: boolean;
  requireExplicitAuthorization: boolean;
  requireIsolatedSandbox: boolean;
  forbiddenPaths: string[];
  cleanupDestinationAfterDrill: boolean;
  maxExecutionWindowSeconds: number;
}

export interface DrillSafetyCheckItem {
  checkId: string;
  code:
    | 'source_isolation'
    | 'backup_isolation'
    | 'forbidden_path'
    | 'authorization'
    | 'sandbox_marker'
    | 'overwrite_policy';
  passed: boolean;
  severity: IssueSeverity;
  message: string;
}

export interface DrillSafetyEvaluation {
  evaluatedAt: string;
  safeToProceed: boolean;
  checks: DrillSafetyCheckItem[];
  blockingReasons: string[];
}

export interface DrillScenarioDefinition {
  scenarioId: string;
  title: string;
  description: string;
  mode: DrillMode;
  targetDatasetIds?: string[];
  expectedOutcome:
    | 'passed'
    | 'passed_with_warnings'
    | 'failed'
    | 'blocked_safety'
    | 'paused_checkpoint';
  expectedFailureCodes?: string[];
  faultInjection?: DrillFaultConfig;
  rtoTargetSeconds?: number;
  tags: string[];
}

export interface DrillExecutionRequest {
  drillId: string;
  scenario: DrillScenarioDefinition;
  backupId: string;
  backupDir: string;
  sourceDir?: string;
  destinationDir: string;
  checkpointDir: string;
  inventory: readonly ComplianceDataset[];
  storageLocations: readonly StorageLocationRecord[];
  policy?: DrReadinessPolicy;
  safetyPolicy?: Partial<DrillSafetyPolicy>;
  authorizedBy?: string;
  authorizationTicket?: string;
  startedAt: string;
  /** Deterministic seconds assigned per phase for reproducible reports and tests. */
  stepDurationSeconds?: number;
  /** Optional explicit abort trigger before executing the named phase. */
  abortBeforePhase?: DrillPhase;
  preserveCheckpointsOnSuccess?: boolean;
}

export interface DrillStepRecord {
  phase: DrillPhase;
  order: number;
  status: DrillStepStatus;
  startedAt: string;
  completedAt: string;
  durationSeconds: number;
  message: string;
  errorCode?: string;
  resumedFromCheckpoint: boolean;
  artifacts: string[];
}

export interface DrillCheckpoint {
  checkpointVersion: '1.0.0';
  drillId: string;
  scenarioId: string;
  backupId: string;
  backupDir: string;
  destinationDir: string;
  completedPhases: DrillPhase[];
  lastCompletedPhase: DrillPhase;
  nextPhase: DrillPhase | null;
  lastTimestamp: string;
  steps: DrillStepRecord[];
  safetyEvaluation?: DrillSafetyEvaluation;
  verification?: BackupBundleVerificationResult;
  recoveryPlan?: RecoveryPlan;
  restorationExecution?: RestorationExecutionRecord;
  validationResult?: RecoveryValidationResult;
  measuredTiming?: MeasuredRecoveryTiming;
  readinessReport?: DisasterRecoveryReadinessReport;
  pauseReason?: string;
  savedAt: string;
  checkpointDigest: string;
}

export interface DrillIssue {
  code: string;
  phase: DrillPhase;
  severity: 'critical' | IssueSeverity;
  datasetId?: string;
  message: string;
}

export interface DrillExecutionResult {
  drillId: string;
  scenarioId: string;
  scenarioTitle: string;
  mode: DrillMode;
  backupId: string;
  destinationDir: string;
  status: DrillStatus;
  expectedOutcome: DrillScenarioDefinition['expectedOutcome'];
  matchedExpectation: boolean;
  startedAt: string;
  completedAt: string;
  totalDurationSeconds: number;
  resumedFromCheckpoint: boolean;
  checkpointPath: string | null;
  cleanupPerformed: boolean;
  safetyEvaluation: DrillSafetyEvaluation;
  steps: DrillStepRecord[];
  issues: DrillIssue[];
  verification?: BackupBundleVerificationResult;
  recoveryPlan?: RecoveryPlan;
  restorationExecution?: RestorationExecutionRecord;
  validationResult?: RecoveryValidationResult;
  measuredTiming?: MeasuredRecoveryTiming;
  readinessReport?: DisasterRecoveryReadinessReport;
  limitations: string[];
  disclaimer: string;
}

export interface DrillResumeOptions {
  resumedAt: string;
  backupDir?: string;
  sourceDir?: string;
  inventory: readonly ComplianceDataset[];
  storageLocations: readonly StorageLocationRecord[];
  scenario: DrillScenarioDefinition;
  policy?: DrReadinessPolicy;
  safetyPolicy?: Partial<DrillSafetyPolicy>;
  authorizedBy?: string;
  authorizationTicket?: string;
  stepDurationSeconds?: number;
  /** Clears fault injection from the original run so resumption completes cleanly. */
  clearFaultInjection?: boolean;
  preserveCheckpointsOnSuccess?: boolean;
}

/** Returns conservative defaults requiring isolation and explicit authorization. */
export function buildDefaultSafetyPolicy(): DrillSafetyPolicy {
  return {
    allowOverwriteDestination: false,
    requireExplicitAuthorization: true,
    requireIsolatedSandbox: true,
    forbiddenPaths: [],
    cleanupDestinationAfterDrill: true,
    maxExecutionWindowSeconds: 1800,
  };
}

/** Advances an ISO-8601 timestamp deterministically by `seconds`. */
export function addSecondsIso(iso: string, seconds: number): string {
  const baseMs = parseTimestampMs(iso);
  return new Date(baseMs + Math.round(seconds * 1000)).toISOString();
}

/** Computes a deterministic SHA-256 digest over checkpoint contents. */
export function computeCheckpointDigest(
  checkpoint: Omit<DrillCheckpoint, 'checkpointDigest'>,
): string {
  const normalized = normalizeForDigest(checkpoint) as unknown as Record<string, unknown>;
  return computeEvidenceDigest(normalized, 'SHA-256');
}