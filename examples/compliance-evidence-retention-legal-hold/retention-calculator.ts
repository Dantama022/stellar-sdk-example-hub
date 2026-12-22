import { RetentionPolicyError } from './retention-policy';
import { RetentionAuditTrail } from './retention-audit-trail';
import {
  RetentionAssignment,
  RetentionDateCalculation,
  RetentionDurationUnit,
  RetentionEvidenceInput,
  RetentionPolicy,
  RetentionStartDateBasis,
} from './types';

export function addDurationUtc(
  start: Date,
  duration: number,
  unit: RetentionDurationUnit,
): Date {
  if (unit === 'hours') {
    return new Date(start.getTime() + duration * 60 * 60 * 1000);
  }
  if (unit === 'days') {
    return new Date(start.getTime() + duration * 24 * 60 * 60 * 1000);
  }
  const totalMonths = unit === 'years' ? duration * 12 : duration;
  const monthIndex = start.getUTCMonth() + totalMonths;
  const targetYear = start.getUTCFullYear() + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const day = Math.min(start.getUTCDate(), lastDayOfTargetMonth);
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      day,
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds(),
    ),
  );
}

function parseTimestamp(value: string | null | undefined): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

export function calculateRetentionDates(
  input: RetentionEvidenceInput,
  policy: RetentionPolicy,
): RetentionDateCalculation {
  const createdMs = parseTimestamp(input.createdAt);
  const observedMs = parseTimestamp(input.observedAt);
  let startMs: number | undefined;
  let basis: RetentionStartDateBasis;

  if (createdMs !== undefined) {
    startMs = createdMs;
    basis = 'created_at';
  } else if (observedMs !== undefined) {
    startMs = observedMs;
    basis = 'observed_at';
  } else {
    return {
      evidenceId: input.evidenceId,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      originalCreatedAt: input.createdAt ?? null,
      originalObservedAt: input.observedAt ?? null,
      startDateBasis: 'missing_timestamp',
      calculable: false,
      explanation:
        'Missing or invalid createdAt and observedAt timestamps; expiration date cannot be calculated',
    };
  }

  const effectiveMs = Date.parse(policy.policyEffectiveDate);
  const prePolicy = startMs < effectiveMs;
  if (prePolicy) {
    startMs = effectiveMs;
    basis = 'policy_effective_date';
  }

  const startDate = new Date(startMs);
  const expirationDate = addDurationUtc(
    startDate,
    policy.retentionDuration,
    policy.retentionDurationUnit,
  );

  return {
    evidenceId: input.evidenceId,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    originalCreatedAt: input.createdAt ?? null,
    originalObservedAt: input.observedAt ?? null,
    retentionStartDate: startDate.toISOString(),
    expirationDate: expirationDate.toISOString(),
    startDateBasis: basis,
    calculable: true,
    explanation:
      `Applied policy ${policy.policyId}@${policy.policyVersion} ` +
      `(${policy.retentionDuration} ${policy.retentionDurationUnit}) from ${basis}` +
      (prePolicy
        ? '; record predates policy effective date, so retention starts at the policy effective date'
        : ''),
  };
}

export class RetentionLedger {
  private readonly assignments = new Map<string, RetentionAssignment>();

  constructor(
    private readonly auditTrail: RetentionAuditTrail = new RetentionAuditTrail(),
  ) {}

  freezeAssignment(
    input: RetentionEvidenceInput,
    policy: RetentionPolicy,
    calculatedAt: string,
    actorId: string,
  ): RetentionAssignment {
    const existing = this.assignments.get(input.evidenceId);
    if (existing) {
      this.auditTrail.record({
        timestamp: calculatedAt,
        actorId,
        kind: 'assignment_frozen',
        evidenceId: input.evidenceId,
        policyId: existing.policyId,
        details:
          `Kept previously calculated expiration ${existing.expirationDate} ` +
          `(policy ${existing.policyId}@${existing.policyVersion}); ` +
          `did not silently apply ${policy.policyId}@${policy.policyVersion}`,
      });
      return JSON.parse(JSON.stringify(existing)) as RetentionAssignment;
    }

    const calculation = calculateRetentionDates(input, policy);
    if (!calculation.calculable || !calculation.retentionStartDate || !calculation.expirationDate) {
      throw new RetentionPolicyError(
        `Cannot calculate retention for ${input.evidenceId}: ${calculation.explanation}`,
      );
    }
    const assignment: RetentionAssignment = {
      assignmentId: `assign-${input.evidenceId}`,
      evidenceId: input.evidenceId,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      retentionStartDate: calculation.retentionStartDate,
      expirationDate: calculation.expirationDate,
      calculatedAt,
      startDateBasis: calculation.startDateBasis,
      frozen: true,
    };
    this.assignments.set(input.evidenceId, assignment);
    this.auditTrail.record({
      timestamp: calculatedAt,
      actorId,
      kind: 'policy_applied',
      evidenceId: input.evidenceId,
      policyId: policy.policyId,
      details: calculation.explanation,
    });
    return JSON.parse(JSON.stringify(assignment)) as RetentionAssignment;
  }

  reassignWithAuthorization(
    evidenceId: string,
    policy: RetentionPolicy,
    input: RetentionEvidenceInput,
    reason: string,
    calculatedAt: string,
    actorId: string,
  ): RetentionAssignment {
    const existing = this.assignments.get(evidenceId);
    if (!existing) {
      return this.freezeAssignment(input, policy, calculatedAt, actorId);
    }
    if (!reason.trim() || !actorId.trim()) {
      throw new RetentionPolicyError('Explicit reassignment requires actorId and reason');
    }
    const calculation = calculateRetentionDates(input, policy);
    if (!calculation.calculable || !calculation.retentionStartDate || !calculation.expirationDate) {
      throw new RetentionPolicyError(`Cannot recalculate retention for ${evidenceId}`);
    }
    const updated: RetentionAssignment = {
      ...existing,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      retentionStartDate: calculation.retentionStartDate,
      expirationDate: calculation.expirationDate,
      calculatedAt,
      startDateBasis: calculation.startDateBasis,
      reassignmentReason: reason,
    };
    this.assignments.set(evidenceId, updated);
    this.auditTrail.record({
      timestamp: calculatedAt,
      actorId,
      kind: 'policy_superseded',
      evidenceId,
      policyId: policy.policyId,
      details:
        `Explicitly recalculated expiration from ${existing.expirationDate} to ${updated.expirationDate}: ${reason}`,
    });
    return JSON.parse(JSON.stringify(updated)) as RetentionAssignment;
  }

  getAssignment(evidenceId: string): RetentionAssignment | undefined {
    const found = this.assignments.get(evidenceId);
    return found ? (JSON.parse(JSON.stringify(found)) as RetentionAssignment) : undefined;
  }

  listAssignments(): RetentionAssignment[] {
    return JSON.parse(JSON.stringify(Array.from(this.assignments.values()))) as RetentionAssignment[];
  }

  isExpired(evidenceId: string, asOf: string): boolean {
    const assignment = this.assignments.get(evidenceId);
    if (!assignment) {
      return false;
    }
    return Date.parse(asOf) >= Date.parse(assignment.expirationDate);
  }
}
