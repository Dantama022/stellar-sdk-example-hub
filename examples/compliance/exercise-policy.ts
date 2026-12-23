/**
 * Exercise governance policy defaults, validation, and definition builders
 * reusing ISSUE-547 DR readiness recovery objectives (ISSUE-550).
 */
import { buildDefaultDrPolicy } from './dr-readiness-evaluator';
import {
  DatasetRecoveryTier,
  DrReadinessPolicy,
  parseTimestampMs,
} from './dr-readiness-types';
import { DrillMode } from './drill-types';
import {
  CompletionEvidenceKind,
  ExerciseDefinition,
  ExerciseObjectiveRequirement,
  ExerciseOwner,
  ExercisePolicy,
  PolicyValidationIssue,
  PolicyValidationResult,
  isValidTimeZone,
} from './exercise-governance-types';

export const DEFAULT_REQUIRED_EVIDENCE_KINDS: readonly CompletionEvidenceKind[] = [
  'drill_execution_record',
  'recovery_validation_report',
  'rpo_rto_assessment',
  'participant_acknowledgement',
];

/** Builds a conservative quarterly governance policy backed by ISSUE-547 defaults. */
export function buildDefaultExercisePolicy(
  overrides: Partial<ExercisePolicy> = {},
): ExercisePolicy {
  const defaultDr = buildDefaultDrPolicy();
  return {
    policyId: 'gov-policy-quarterly-dr',
    policyVersion: '1.0.0',
    name: 'Quarterly Compliance Recovery Exercise Policy',
    description:
      'Requires quarterly full recovery drills over compliance audit datasets with ' +
      'dual-role approval, RPO/RTO checks, and verified completion evidence.',
    frequency: 'quarterly',
    requiredScenarioIds: ['scenario-full-restore-happy'],
    requiredDatasetIds: ['ds-evidence', 'ds-decisions', 'ds-policies', 'ds-lifecycle'],
    requiredApproverRoles: ['dr_lead', 'compliance_lead'],
    requiredParticipantRoles: ['dr_lead', 'platform_engineer'],
    minApprovals: 2,
    requireDistinctOwnerAndApprover: true,
    allowDryRunAsCompletion: false,
    requireValidationResult: true,
    requireRpoRtoAssessment: true,
    requireRemediationForFailures: true,
    requiredEvidenceKinds: [...DEFAULT_REQUIRED_EVIDENCE_KINDS],
    approachingDueDays: 14,
    maxScheduleExtensions: 1,
    maxExceptionDurationDays: 30,
    allowExceptions: true,
    effectiveFrom: '2026-01-01T09:00:00.000Z',
    timezone: 'UTC',
    drPolicyRef: {
      policyId: defaultDr.policyId,
      policyVersion: defaultDr.policyVersion,
      tiers: defaultDr.tiers,
    },
    ...overrides,
  };
}

export interface ValidatePolicyOptions {
  knownScenarioIds?: readonly string[];
}

/** Validates an exercise policy, rejecting incomplete or contradictory rules. */
export function validateExercisePolicy(
  policy: ExercisePolicy,
  options: ValidatePolicyOptions = {},
): PolicyValidationResult {
  const errors: PolicyValidationIssue[] = [];
  const warnings: PolicyValidationIssue[] = [];

  if (!policy.policyId?.trim()) {
    errors.push({
      code: 'empty_policy_id',
      field: 'policyId',
      severity: 'error',
      message: 'policyId must be a non-empty string.',
    });
  }
  if (!policy.policyVersion?.trim()) {
    errors.push({
      code: 'empty_policy_version',
      field: 'policyVersion',
      severity: 'error',
      message: 'policyVersion must be a non-empty string.',
    });
  }
  if (!policy.name?.trim()) {
    errors.push({
      code: 'empty_policy_name',
      field: 'name',
      severity: 'error',
      message: 'name must be a non-empty string.',
    });
  }

  try {
    parseTimestampMs(policy.effectiveFrom);
  } catch {
    errors.push({
      code: 'invalid_effective_from',
      field: 'effectiveFrom',
      severity: 'error',
      message: `effectiveFrom "${policy.effectiveFrom}" is not a valid ISO-8601 timestamp.`,
    });
  }

  if (!isValidTimeZone(policy.timezone)) {
    errors.push({
      code: 'invalid_timezone',
      field: 'timezone',
      severity: 'error',
      message: `timezone "${policy.timezone}" is not a valid IANA timezone.`,
    });
  }

  if (policy.requiredScenarioIds.length === 0) {
    errors.push({
      code: 'missing_required_scenarios',
      field: 'requiredScenarioIds',
      severity: 'error',
      message: 'Policy must require at least one recovery scenario.',
    });
  } else {
    const seen = new Set<string>();
    for (const id of policy.requiredScenarioIds) {
      if (seen.has(id)) {
        errors.push({
          code: 'duplicate_required_scenario',
          field: 'requiredScenarioIds',
          severity: 'error',
          message: `Duplicate scenario ID "${id}" in requiredScenarioIds.`,
        });
      }
      seen.add(id);
      if (options.knownScenarioIds && !options.knownScenarioIds.includes(id)) {
        errors.push({
          code: 'unknown_scenario_id',
          field: 'requiredScenarioIds',
          severity: 'error',
          message: `Required scenario "${id}" is not registered in the scenario catalog.`,
        });
      }
    }
  }

  if (policy.requiredDatasetIds.length === 0) {
    errors.push({
      code: 'missing_required_datasets',
      field: 'requiredDatasetIds',
      severity: 'error',
      message: 'Policy must specify at least one required dataset for exercise coverage.',
    });
  } else if (new Set(policy.requiredDatasetIds).size !== policy.requiredDatasetIds.length) {
    errors.push({
      code: 'duplicate_required_dataset',
      field: 'requiredDatasetIds',
      severity: 'error',
      message: 'requiredDatasetIds must not contain duplicate entries.',
    });
  }

  if (policy.minApprovals < 0 || !Number.isInteger(policy.minApprovals)) {
    errors.push({
      code: 'invalid_min_approvals',
      field: 'minApprovals',
      severity: 'error',
      message: 'minApprovals must be a non-negative integer.',
    });
  } else if (policy.minApprovals > 0 && policy.requiredApproverRoles.length === 0) {
    errors.push({
      code: 'contradictory_approval_roles',
      field: 'requiredApproverRoles',
      severity: 'error',
      message: 'minApprovals > 0 requires at least one role in requiredApproverRoles.',
    });
  } else if (policy.minApprovals > policy.requiredApproverRoles.length) {
    errors.push({
      code: 'contradictory_approval_count',
      field: 'minApprovals',
      severity: 'error',
      message: `minApprovals (${policy.minApprovals}) exceeds requiredApproverRoles count (${policy.requiredApproverRoles.length}).`,
    });
  }

  if (policy.requiredEvidenceKinds.length === 0) {
    errors.push({
      code: 'missing_required_evidence',
      field: 'requiredEvidenceKinds',
      severity: 'error',
      message: 'Policy must require at least one completion evidence kind.',
    });
  }

  if (
    policy.requireRpoRtoAssessment &&
    !policy.requiredEvidenceKinds.includes('rpo_rto_assessment')
  ) {
    warnings.push({
      code: 'rpo_rto_evidence_implicit',
      field: 'requiredEvidenceKinds',
      severity: 'warning',
      message:
        'requireRpoRtoAssessment is enabled while "rpo_rto_assessment" is omitted from requiredEvidenceKinds.',
    });
  }

  if (policy.approachingDueDays < 0) {
    errors.push({
      code: 'invalid_approaching_due_days',
      field: 'approachingDueDays',
      severity: 'error',
      message: 'approachingDueDays must be >= 0.',
    });
  }

  if (!policy.allowExceptions && policy.maxScheduleExtensions > 0) {
    errors.push({
      code: 'contradictory_exception_policy',
      field: 'maxScheduleExtensions',
      severity: 'error',
      message: 'maxScheduleExtensions must be 0 when allowExceptions is false.',
    });
  }

  if (policy.allowExceptions && policy.maxExceptionDurationDays <= 0) {
    errors.push({
      code: 'invalid_exception_duration',
      field: 'maxExceptionDurationDays',
      severity: 'error',
      message: 'maxExceptionDurationDays must be > 0 when allowExceptions is true.',
    });
  }

  if (policy.allowDryRunAsCompletion) {
    warnings.push({
      code: 'dry_run_completion_allowed',
      field: 'allowDryRunAsCompletion',
      severity: 'warning',
      message: 'Policy allows dry-run drills to satisfy exercise completion requirements.',
    });
  }

  if (policy.drPolicyRef) {
    for (const tierPolicy of Object.values(policy.drPolicyRef.tiers)) {
      if (tierPolicy.maxRpoMinutes <= 0 || tierPolicy.maxRtoSeconds <= 0) {
        errors.push({
          code: 'invalid_dr_objectives',
          field: `drPolicyRef.tiers.${tierPolicy.tier}`,
          severity: 'error',
          message: `Tier "${tierPolicy.tier}" must have positive maxRpoMinutes and maxRtoSeconds.`,
        });
      }
    }
  }

  return {
    policyId: policy.policyId,
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/** Derives exercise RPO/RTO targets directly from an ISSUE-547 DrReadinessPolicy. */
export function deriveObjectivesFromDrPolicy(
  drPolicy: Pick<DrReadinessPolicy, 'policyId' | 'policyVersion' | 'tiers'>,
  tier: DatasetRecoveryTier,
): ExerciseObjectiveRequirement {
  const tierPolicy = drPolicy.tiers[tier];
  return {
    tier,
    maxRpoMinutes: tierPolicy.maxRpoMinutes,
    maxRtoSeconds: tierPolicy.maxRtoSeconds,
    sourceDrPolicyId: drPolicy.policyId,
    sourceDrPolicyVersion: drPolicy.policyVersion,
  };
}

export interface CreateExerciseDefinitionInput {
  exerciseId: string;
  title: string;
  scenarioId: string;
  mode?: DrillMode;
  targetDatasetIds?: string[];
  scopeDescription: string;
  tier: DatasetRecoveryTier;
  policy: ExercisePolicy;
  drPolicy?: DrReadinessPolicy;
  owner: ExerciseOwner | null;
  assignedBy?: string;
  assignedAt?: string;
  additionalEvidenceKinds?: CompletionEvidenceKind[];
}

/** Creates an ExerciseDefinition inheriting objectives and governance defaults from policies. */
export function createExerciseDefinition(
  input: CreateExerciseDefinitionInput,
): ExerciseDefinition {
  const drSource = input.drPolicy ?? input.policy.drPolicyRef ?? buildDefaultDrPolicy();
  const evidenceSet = new Set<CompletionEvidenceKind>([
    ...input.policy.requiredEvidenceKinds,
    ...(input.additionalEvidenceKinds ?? []),
  ]);

  return {
    exerciseId: input.exerciseId,
    policyId: input.policy.policyId,
    title: input.title,
    scenarioId: input.scenarioId,
    mode: input.mode ?? 'full_execution',
    targetDatasetIds: [...(input.targetDatasetIds ?? input.policy.requiredDatasetIds)],
    scopeDescription: input.scopeDescription,
    tier: input.tier,
    requiredObjectives: deriveObjectivesFromDrPolicy(drSource, input.tier),
    frequency: input.policy.frequency,
    owner: input.owner ? { ...input.owner } : null,
    ownershipHistory: input.owner
      ? [
          {
            previousOwnerId: null,
            newOwnerId: input.owner.ownerId,
            changedAt: input.assignedAt ?? input.policy.effectiveFrom,
            changedBy: input.assignedBy ?? 'policy-initializer',
            reason: 'Initial exercise ownership assignment.',
          },
        ]
      : [],
    requiredApproverRoles: [...input.policy.requiredApproverRoles],
    requiredParticipantRoles: [...input.policy.requiredParticipantRoles],
    expectedEvidenceKinds: [...evidenceSet],
  };
}