/**
 * Shared models and deterministic fingerprint helpers for recovery drill result
 * analysis, failure classification, remediation tracking, effectiveness checks,
 * and regression detection (ISSUE-549).
 *
 * All identifiers are prefixed with `Drill*` to avoid colliding with ISSUE-528
 * QA remediation models in `examples/compliance/types.ts`.
 */
import { DisasterRecoveryReadinessReport } from './dr-readiness-types';
import {
  DrillExecutionResult,
  DrillPhase,
  DrillScenarioDefinition,
  DrillStatus,
} from './drill-types';

export const DRILL_ANALYSIS_DISCLAIMER =
  'Application-level recovery drill analysis only. Effective local remediations reflect ' +
  'sandbox drill evidence supplied to this analyzer and do not prove unverified cloud ' +
  'failover or Stellar ledger availability.';

export type DrillFailureCategory =
  | 'integrity_corruption'
  | 'missing_dependency'
  | 'version_incompatibility'
  | 'restoration_failure'
  | 'validation_failure'
  | 'rto_breach'
  | 'safety_violation'
  | 'readiness_gap'
  | 'operational_interruption'
  | 'unknown_failure';

export type DrillFailureSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface DrillFailureClassification {
  classificationId: string;
  drillId: string;
  scenarioId: string;
  phase: DrillPhase;
  issueCode: string;
  category: DrillFailureCategory;
  severity: DrillFailureSeverity;
  fingerprint: string;
  datasetId?: string;
  expectedByScenario: boolean;
  rootCauseHint: string;
  recommendedAction: string;
  message: string;
}

export interface DrillOutcomeSummary {
  drillId: string;
  scenarioId: string;
  scenarioTitle: string;
  status: DrillStatus;
  expectedOutcome: DrillExecutionResult['expectedOutcome'];
  matchedExpectation: boolean;
  unexpectedFailureCount: number;
  expectedFailureCount: number;
  warningCount: number;
  totalDurationSeconds: number;
  measuredRtoSeconds: number | null;
  rtoTargetSeconds: number | null;
  postDrillReadinessStatus: DisasterRecoveryReadinessReport['overallStatus'] | null;
  postDrillReadinessScore: number | null;
  resumedFromCheckpoint: boolean;
  classifications: DrillFailureClassification[];
}

export interface DrillSuiteAnalysis {
  analysisId: string;
  analyzedAt: string;
  totalDrills: number;
  passedCount: number;
  passedWithWarningsCount: number;
  failedCount: number;
  blockedCount: number;
  pausedOrAbortedCount: number;
  expectationMatchRate: number;
  unexpectedFailureCount: number;
  averageMeasuredRtoSeconds: number | null;
  maxMeasuredRtoSeconds: number | null;
  failuresByCategory: Record<DrillFailureCategory, number>;
  failuresByPhase: Partial<Record<DrillPhase, number>>;
  drillSummaries: DrillOutcomeSummary[];
  actionableFindings: DrillFailureClassification[];
  limitations: string[];
}

export type DrillRemediationStatus =
  | 'open'
  | 'in_progress'
  | 'implemented'
  | 'verified'
  | 'reopened'
  | 'closed'
  | 'rejected';

export type DrillRemediationVerificationMethod =
  | 'follow_up_drill'
  | 'automated_test'
  | 'manual_review';

export interface DrillRemediationHistoryEntry {
  fromStatus: DrillRemediationStatus | null;
  toStatus: DrillRemediationStatus;
  changedAt: string;
  changedBy: string;
  note: string;
  verificationDrillId?: string;
}

export interface DrillRemediationRecord {
  remediationId: string;
  title: string;
  description: string;
  owner: string;
  targetCompletionDate: string;
  linkedDrillIds: string[];
  linkedFailureFingerprints: string[];
  failureCategory: DrillFailureCategory;
  severity: DrillFailureSeverity;
  status: DrillRemediationStatus;
  verificationMethod: DrillRemediationVerificationMethod;
  createdAt: string;
  updatedAt: string;
  implementedAt?: string;
  verifiedAt?: string;
  closedAt?: string;
  verificationDrillId?: string;
  history: DrillRemediationHistoryEntry[];
}

export interface DrillRemediationBacklogSummary {
  total: number;
  openCount: number;
  inProgressCount: number;
  implementedCount: number;
  verifiedCount: number;
  reopenedCount: number;
  closedCount: number;
  rejectedCount: number;
  unresolvedCriticalCount: number;
}

export type DrillRemediationVerdict =
  | 'effective'
  | 'ineffective'
  | 'insufficient_evidence'
  | 'not_implemented';

export interface DrillRemediationEffectivenessInput {
  remediation: DrillRemediationRecord;
  preDrills: readonly DrillExecutionResult[];
  postDrills: readonly DrillExecutionResult[];
  evaluatedAt: string;
  observationWindowDays: number;
  minPostDrillRuns: number;
  requirePassingPostDrill: boolean;
  maxRtoSeconds?: number;
  scenarioMap?: ReadonlyMap<string, DrillScenarioDefinition>;
}

export interface DrillRemediationEffectivenessResult {
  remediationId: string;
  verdict: DrillRemediationVerdict;
  isEffective: boolean;
  preFailureCount: number;
  postFailureCount: number;
  eligiblePostDrillCount: number;
  excludedPostDrillCount: number;
  recurrenceRate: number;
  preAverageRtoSeconds: number | null;
  postAverageRtoSeconds: number | null;
  rtoDeltaSeconds: number | null;
  reasons: string[];
}

export type DrillRegressionType =
  | 'previously_resolved_failure'
  | 'pass_to_fail_transition'
  | 'rto_degradation'
  | 'readiness_score_drop'
  | 'new_unexpected_failure'
  | 'safety_guard_regression';

export interface DrillRegressionThresholds {
  maxRtoIncreaseSeconds: number;
  /** Minimum proportional increase (e.g., 0.25 = 25%) required alongside seconds delta. */
  maxRtoIncreaseRatio: number;
  maxReadinessScoreDrop: number;
}

export interface DrillRegressionAlert {
  alertId: string;
  regressionType: DrillRegressionType;
  severity: DrillFailureSeverity;
  scenarioId: string;
  baselineDrillId: string | null;
  currentDrillId: string;
  fingerprint: string;
  linkedRemediationId?: string;
  detectedAt: string;
  message: string;
  evidence: Record<string, string | number | boolean | null>;
}

export interface DrillRegressionReport {
  reportId: string;
  detectedAt: string;
  baselineDrillCount: number;
  currentDrillCount: number;
  thresholds: DrillRegressionThresholds;
  alerts: DrillRegressionAlert[];
  regressedScenarioIds: string[];
  hasCriticalRegression: boolean;
}

export interface DrillAnalysisReport {
  reportId: string;
  generatedAt: string;
  suiteAnalysis: DrillSuiteAnalysis;
  remediations: DrillRemediationRecord[];
  backlogSummary: DrillRemediationBacklogSummary;
  effectivenessResults: DrillRemediationEffectivenessResult[];
  regressionReport?: DrillRegressionReport;
  limitations: string[];
  disclaimer: string;
}

/** Deterministic fingerprint used to correlate recurring failures across drills. */
export function buildFailureFingerprint(
  category: DrillFailureCategory,
  issueCode: string,
  phase: DrillPhase,
  datasetId?: string,
): string {
  const scope = datasetId ? `:${datasetId}` : '';
  return `${category}:${phase}:${issueCode}${scope}`;
}

/** Rounds numeric metrics cleanly to two decimal places. */
export function roundMetric(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Severity ranking helper (lower index = higher severity). */
export const DRILL_SEVERITY_RANK: Record<DrillFailureSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};