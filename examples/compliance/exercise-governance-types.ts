/**
 * Shared models and deterministic timezone/date utilities for disaster recovery
 * exercise governance, scheduling, ownership, approval, completion verification,
 * and exception management (ISSUE-550).
 *
 * Application-level compliance governance only; not a Stellar protocol feature
 * and independent of external calendar or scheduling services.
 */
import {
  DatasetRecoveryTier,
  DrReadinessPolicy,
  RpoRtoAssessment,
  parseTimestampMs,
} from './dr-readiness-types';
import { DrillRemediationRecord } from './drill-analysis-types';
import { DrillExecutionResult, DrillMode } from './drill-types';

export const EXERCISE_GOVERNANCE_DISCLAIMER =
  'Application-level recovery exercise governance only. Schedules, approvals, and verified ' +
  'completion records reflect local compliance governance over synthetic fixtures and do not ' +
  'represent a Stellar protocol capability or external production calendar enforcement.';

export type ExerciseFrequency = 'monthly' | 'quarterly' | 'semi_annual' | 'annual';

export type GovernanceSeverity = 'critical' | 'high' | 'medium' | 'low';

export type CompletionEvidenceKind =
  | 'drill_execution_record'
  | 'recovery_validation_report'
  | 'rpo_rto_assessment'
  | 'participant_acknowledgement'
  | 'post_mortem_summary'
  | 'remediation_ticket';

export interface ExerciseObjectiveRequirement {
  tier: DatasetRecoveryTier;
  maxRpoMinutes: number;
  maxRtoSeconds: number;
  sourceDrPolicyId: string;
  sourceDrPolicyVersion: string;
}

export interface ExercisePolicy {
  policyId: string;
  policyVersion: string;
  name: string;
  description: string;
  frequency: ExerciseFrequency;
  requiredScenarioIds: string[];
  requiredDatasetIds: string[];
  requiredApproverRoles: string[];
  requiredParticipantRoles: string[];
  minApprovals: number;
  requireDistinctOwnerAndApprover: boolean;
  allowDryRunAsCompletion: boolean;
  requireValidationResult: boolean;
  requireRpoRtoAssessment: boolean;
  requireRemediationForFailures: boolean;
  requiredEvidenceKinds: CompletionEvidenceKind[];
  approachingDueDays: number;
  maxScheduleExtensions: number;
  maxExceptionDurationDays: number;
  allowExceptions: boolean;
  effectiveFrom: string;
  /** Explicit IANA timezone used for recurring calendar date boundaries (e.g. "UTC", "America/New_York"). */
  timezone: string;
  /** Optional snapshot reference to the governing ISSUE-547 DR readiness policy. */
  drPolicyRef?: Pick<DrReadinessPolicy, 'policyId' | 'policyVersion' | 'tiers'>;
}

export interface PolicyValidationIssue {
  code: string;
  field: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface PolicyValidationResult {
  policyId: string;
  valid: boolean;
  errors: PolicyValidationIssue[];
  warnings: PolicyValidationIssue[];
}

export interface ExerciseOwner {
  ownerId: string;
  name: string;
  role: string;
  contact?: string;
}

export interface OwnershipHistoryEntry {
  previousOwnerId: string | null;
  newOwnerId: string;
  changedAt: string;
  changedBy: string;
  reason: string;
}

export interface ExerciseDefinition {
  exerciseId: string;
  policyId: string;
  title: string;
  scenarioId: string;
  mode: DrillMode;
  targetDatasetIds: string[];
  scopeDescription: string;
  tier: DatasetRecoveryTier;
  requiredObjectives: ExerciseObjectiveRequirement;
  frequency: ExerciseFrequency;
  owner: ExerciseOwner | null;
  ownershipHistory: OwnershipHistoryEntry[];
  requiredApproverRoles: string[];
  requiredParticipantRoles: string[];
  expectedEvidenceKinds: CompletionEvidenceKind[];
}

export type ScheduledExerciseStatus =
  | 'scheduled'
  | 'in_progress'
  | 'executed'
  | 'completed'
  | 'cancelled';

export interface ScheduleChangeEntry {
  changedAt: string;
  changedBy: string;
  reason: string;
  previousWindowStartAt: string;
  previousWindowEndAt: string;
  previousDueAt: string;
  newWindowStartAt: string;
  newWindowEndAt: string;
  newDueAt: string;
}

export interface ScheduledExercise {
  scheduleId: string;
  exerciseId: string;
  policyId: string;
  occurrenceNumber: number;
  windowStartAt: string;
  windowEndAt: string;
  dueAt: string;
  timezone: string;
  status: ScheduledExerciseStatus;
  changeHistory: ScheduleChangeEntry[];
}

export interface ScheduleConflict {
  conflictId: string;
  type: 'window_overlap' | 'owner_conflict' | 'dataset_overlap';
  severity: GovernanceSeverity;
  scheduleIds: [string, string];
  exerciseIds: [string, string];
  overlapStartAt: string;
  overlapEndAt: string;
  detail: string;
}

export type ApprovalDecision = 'approved' | 'rejected';

export interface ApprovalRecord {
  approvalId: string;
  scheduleId: string;
  exerciseId: string;
  approverId: string;
  approverName: string;
  role: string;
  decision: ApprovalDecision;
  decidedAt: string;
  rationale: string;
  ticketRef?: string;
}

export type ApprovalGateStatus = 'approved' | 'pending' | 'rejected' | 'blocked';

export interface ApprovalEvaluationResult {
  scheduleId: string;
  exerciseId: string;
  status: ApprovalGateStatus;
  canExecute: boolean;
  approvedCount: number;
  requiredMinApprovals: number;
  missingRequiredRoles: string[];
  eligibleApprovals: ApprovalRecord[];
  rejectedApprovals: ApprovalRecord[];
  selfApprovalViolations: ApprovalRecord[];
  findings: GovernanceFinding[];
  history: ApprovalRecord[];
}

export interface ParticipationRecord {
  participantId: string;
  name: string;
  role: string;
  acknowledged: boolean;
  acknowledgedAt?: string;
  notes?: string;
}

export interface EvidenceReference {
  evidenceId: string;
  kind: CompletionEvidenceKind;
  ref: string;
  submittedAt: string;
  submittedBy: string;
  description?: string;
}

export interface ExerciseCompletionRecord {
  completionId: string;
  scheduleId: string;
  exerciseId: string;
  executedAt: string;
  executionStatus: 'completed' | 'completed_with_warnings' | 'failed' | 'aborted';
  drillResult?: DrillExecutionResult;
  rpoRtoAssessment?: RpoRtoAssessment;
  participants: ParticipationRecord[];
  evidenceReferences: EvidenceReference[];
  documentedFindings: string[];
  remediationRecords: DrillRemediationRecord[];
  remediationIds: string[];
  submittedBy: string;
  notes?: string;
}

export type CompletionVerificationStatus =
  | 'verified_compliant'
  | 'executed_unverified'
  | 'incomplete_evidence'
  | 'failed_verification';

export interface CompletionVerificationResult {
  completionId: string;
  scheduleId: string;
  exerciseId: string;
  verifiedAt: string;
  status: CompletionVerificationStatus;
  executed: boolean;
  verifiedCompliant: boolean;
  validationPassed: boolean | null;
  rpoCompliant: boolean | null;
  rtoCompliant: boolean | null;
  remediationLinked: boolean | null;
  missingEvidenceKinds: CompletionEvidenceKind[];
  missingParticipantRoles: string[];
  findings: GovernanceFinding[];
}

export type ScheduleExceptionStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'revoked';

export interface ExceptionHistoryEntry {
  status: ScheduleExceptionStatus;
  changedAt: string;
  changedBy: string;
  note: string;
}

export interface ScheduleExceptionRecord {
  exceptionId: string;
  scheduleId: string;
  exerciseId: string;
  policyId: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  status: ScheduleExceptionStatus;
  originalDueAt: string;
  extendedDueAt: string;
  expiresAt: string;
  /** Explicitly confirms exceptions never alter the underlying exercise policy. */
  policyModified: false;
  history: ExceptionHistoryEntry[];
}

export type ScheduleTimelinessState =
  | 'completed_verified'
  | 'executed_unverified'
  | 'deferred_by_exception'
  | 'overdue'
  | 'approaching_due'
  | 'upcoming'
  | 'cancelled';

export interface ScheduleTimelinessRecord {
  scheduleId: string;
  exerciseId: string;
  originalDueAt: string;
  effectiveDueAt: string;
  state: ScheduleTimelinessState;
  daysUntilDue: number;
  activeExceptionId: string | null;
}

export interface GovernanceFinding {
  findingId: string;
  code: string;
  category:
    | 'policy'
    | 'schedule'
    | 'ownership'
    | 'approval'
    | 'completion'
    | 'exception'
    | 'overdue';
  severity: GovernanceSeverity;
  exerciseId?: string;
  scheduleId?: string;
  message: string;
  recommendedAction: string;
}

export interface GovernanceComplianceReport {
  reportId: string;
  generatedAt: string;
  timezone: string;
  policies: ExercisePolicy[];
  upcomingExercises: ScheduleTimelinessRecord[];
  overdueExercises: ScheduleTimelinessRecord[];
  completedVerifiedScheduleIds: string[];
  executedUnverifiedScheduleIds: string[];
  scheduleConflicts: ScheduleConflict[];
  approvalEvaluations: ApprovalEvaluationResult[];
  ownershipSummary: {
    totalExercises: number;
    assignedCount: number;
    unassignedExerciseIds: string[];
  };
  completionVerifications: CompletionVerificationResult[];
  exceptions: ScheduleExceptionRecord[];
  expiredExceptionIds: string[];
  findings: GovernanceFinding[];
  requiredFollowUpActions: string[];
  limitations: string[];
  disclaimer: string;
}

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export const FREQUENCY_MONTHS: Record<ExerciseFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  semi_annual: 6,
  annual: 12,
};

export const GOVERNANCE_SEVERITY_RANK: Record<GovernanceSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Validates whether a string is a recognized IANA timezone identifier. */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || !timeZone.trim()) {
    return false;
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Extracts calendar date/time components for a UTC epoch millisecond inside `timeZone`. */
export function getLocalDateParts(utcMs: number, timeZone: string): LocalDateParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(new Date(utcMs));
  const lookup = (type: Intl.DateTimeFormatPartTypes): number => {
    const val = parts.find((p) => p.type === type)?.value;
    return val ? Number(val) : 0;
  };

  const rawHour = lookup('hour');
  return {
    year: lookup('year'),
    month: lookup('month'),
    day: lookup('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: lookup('minute'),
    second: lookup('second'),
  };
}

/** Returns timezone offset from UTC in milliseconds at `utcMs` (positive east of UTC). */
export function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const local = getLocalDateParts(utcMs, timeZone);
  const asUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  // Strip sub-second precision from utcMs to prevent fractional offset drift.
  const roundedUtc = Math.floor(utcMs / 1000) * 1000;
  return asUtc - roundedUtc;
}

/** Converts wall-clock components in `timeZone` into a canonical UTC ISO-8601 string. */
export function zonedDateTimeToUtcIso(parts: LocalDateParts, timeZone: string): string {
  const guessUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const offset1 = getTimeZoneOffsetMs(guessUtc, timeZone);
  const adjusted1 = guessUtc - offset1;
  const offset2 = getTimeZoneOffsetMs(adjusted1, timeZone);
  return new Date(guessUtc - offset2).toISOString();
}

/** Returns days in the given 1-indexed calendar month/year (handles leap years). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Adds calendar months inside `timeZone`, preserving wall-clock time-of-day
 * across DST changes and clamping day-of-month to valid month-end dates
 * (e.g., Jan 31 + 1 month -> Feb 28 or Feb 29 on leap years).
 */
export function addMonthsInTimeZone(iso: string, months: number, timeZone: string): string {
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError(`Invalid IANA timezone: "${timeZone}".`);
  }
  const utcMs = parseTimestampMs(iso);
  const local = getLocalDateParts(utcMs, timeZone);

  const totalMonths = local.year * 12 + (local.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = daysInMonth(targetYear, targetMonth);
  const targetDay = Math.min(local.day, maxDay);

  return zonedDateTimeToUtcIso(
    {
      year: targetYear,
      month: targetMonth,
      day: targetDay,
      hour: local.hour,
      minute: local.minute,
      second: local.second,
    },
    timeZone,
  );
}

/** Adds whole days cleanly in UTC epoch time. */
export function addDaysIso(iso: string, days: number): string {
  return new Date(parseTimestampMs(iso) + days * 86400 * 1000).toISOString();
}

/** Formats a UTC ISO string into a readable `YYYY-MM-DD HH:MM:SS <TZ>` display string. */
export function formatIsoInTimeZone(iso: string, timeZone: string): string {
  const parts = getLocalDateParts(parseTimestampMs(iso), timeZone);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ` +
    `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)} ${timeZone}`
  );
}