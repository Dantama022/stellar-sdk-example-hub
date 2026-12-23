/**
 * Validates completed recovery exercises against governance evidence, validation,
 * ISSUE-547 RPO/RTO assessments, participant acknowledgements, approvals, and
 * ISSUE-549 remediation references. Clearly distinguishes executed vs verified
 * compliant exercises (ISSUE-550).
 */
import {
  ApprovalEvaluationResult,
  CompletionEvidenceKind,
  CompletionVerificationResult,
  CompletionVerificationStatus,
  ExerciseCompletionRecord,
  ExerciseDefinition,
  ExercisePolicy,
  GovernanceFinding,
} from './exercise-governance-types';

export interface ValidateCompletionOptions {
  verifiedAt: string;
  approvalEvaluation?: ApprovalEvaluationResult;
}

/**
 * Verifies whether an executed exercise satisfies every governance requirement
 * for completion compliance.
 */
export function validateExerciseCompletion(
  exercise: ExerciseDefinition,
  policy: ExercisePolicy,
  completion: ExerciseCompletionRecord,
  options: ValidateCompletionOptions,
): CompletionVerificationResult {
  const findings: GovernanceFinding[] = [];
  const executed =
    completion.executionStatus === 'completed' ||
    completion.executionStatus === 'completed_with_warnings' ||
    completion.executionStatus === 'failed';

  const evidenceKindsPresent = new Set<CompletionEvidenceKind>(
    completion.evidenceReferences.filter((e) => Boolean(e.ref?.trim())).map((e) => e.kind),
  );

  // Auto-recognize embedded structured artifacts as evidence when present.
  if (completion.drillResult) {
    evidenceKindsPresent.add('drill_execution_record');
    if (completion.drillResult.validationResult) {
      evidenceKindsPresent.add('recovery_validation_report');
    }
  }
  if (completion.rpoRtoAssessment) {
    evidenceKindsPresent.add('rpo_rto_assessment');
  }
  if (completion.participants.some((p) => p.acknowledged)) {
    evidenceKindsPresent.add('participant_acknowledgement');
  }
  if (
    completion.remediationIds.length > 0 ||
    completion.remediationRecords.length > 0
  ) {
    evidenceKindsPresent.add('remediation_ticket');
  }

  let hasHardFailure = false;
  let hasMissingEvidence = false;

  // 1. Execution record and dry-run gate.
  if (!completion.drillResult) {
    hasMissingEvidence = true;
    findings.push({
      findingId: `cmp-nodrill-${completion.completionId}`,
      code: 'missing_execution_record',
      category: 'completion',
      severity: 'high',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: `Completion "${completion.completionId}" does not attach an ISSUE-548 DrillExecutionResult.`,
      recommendedAction: 'Attach the executed drill record for verification.',
    });
  } else {
    if (completion.drillResult.mode === 'dry_run' && !policy.allowDryRunAsCompletion) {
      hasHardFailure = true;
      findings.push({
        findingId: `cmp-dryrun-${completion.completionId}`,
        code: 'dry_run_not_accepted',
        category: 'completion',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message: 'Dry-run drill cannot satisfy completion under current governance policy.',
        recommendedAction: 'Execute a full_execution recovery drill.',
      });
    }
    if (completion.drillResult.scenarioId !== exercise.scenarioId) {
      hasHardFailure = true;
      findings.push({
        findingId: `cmp-scen-${completion.completionId}`,
        code: 'scenario_mismatch',
        category: 'completion',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message:
          `Drill scenario "${completion.drillResult.scenarioId}" does not match ` +
          `expected exercise scenario "${exercise.scenarioId}".`,
        recommendedAction: 'Run the scenario mandated by the exercise definition.',
      });
    }
    if (
      completion.drillResult.status === 'failed' ||
      completion.drillResult.status === 'blocked_safety' ||
      completion.drillResult.status === 'aborted'
    ) {
      hasHardFailure = true;
      findings.push({
        findingId: `cmp-drillfail-${completion.completionId}`,
        code: `drill_${completion.drillResult.status}`,
        category: 'completion',
        severity: 'critical',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message: `Attached drill ended with non-passing status "${completion.drillResult.status}".`,
        recommendedAction: 'Remediate drill failures and execute a passing follow-up drill.',
      });
    }
  }

  // 2. Mandatory approval check (prevents unapproved runs from being marked verified compliant).
  if (options.approvalEvaluation && !options.approvalEvaluation.canExecute) {
    hasHardFailure = true;
    findings.push({
      findingId: `cmp-unapproved-${completion.completionId}`,
      code: 'completed_without_mandatory_approval',
      category: 'approval',
      severity: 'critical',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: `Exercise "${completion.scheduleId}" ran without required approvals (status=${options.approvalEvaluation.status}).`,
      recommendedAction: 'Obtain retrospective exception review and enforce pre-execution approval.',
    });
  }

  // 3. Recovery validation check.
  let validationPassed: boolean | null = null;
  if (completion.drillResult?.validationResult) {
    validationPassed = completion.drillResult.validationResult.valid;
    if (!validationPassed) {
      hasHardFailure = true;
      findings.push({
        findingId: `cmp-valfail-${completion.completionId}`,
        code: 'recovery_validation_failed',
        category: 'completion',
        severity: 'critical',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message: 'Post-restore validation reported invalid datasets or lifecycle errors.',
        recommendedAction: 'Inspect validation findings and link a remediation record.',
      });
    }
  } else if (policy.requireValidationResult) {
    hasMissingEvidence = true;
    findings.push({
      findingId: `cmp-noval-${completion.completionId}`,
      code: 'missing_recovery_validation',
      category: 'completion',
      severity: 'high',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: 'Required post-restore validation result is missing.',
      recommendedAction: 'Include validation output from a full recovery drill.',
    });
  }

  // 4. RPO & RTO assessment check against ISSUE-547 objectives.
  let rpoCompliant: boolean | null = null;
  let rtoCompliant: boolean | null = null;
  if (completion.rpoRtoAssessment) {
    const assessment = completion.rpoRtoAssessment;
    const targetIds = new Set(exercise.targetDatasetIds);
    const scopedRpo = assessment.rpoResults.filter((r) => targetIds.has(r.datasetId));
    const scopedRto = assessment.rtoResults.filter((r) => targetIds.has(r.datasetId));

    const rpoBad = scopedRpo.filter((r) => r.status === 'breached' || r.status === 'unverified');
    const rtoBad = scopedRto.filter((r) => r.status === 'breached' || r.status === 'unverified');
    const rtoOverTarget = scopedRto.filter(
      (r) =>
        r.totalRecoverySeconds !== null &&
        r.totalRecoverySeconds > exercise.requiredObjectives.maxRtoSeconds,
    );

    rpoCompliant = scopedRpo.length > 0 && rpoBad.length === 0;
    rtoCompliant = scopedRto.length > 0 && rtoBad.length === 0 && rtoOverTarget.length === 0;

    if (!rpoCompliant) {
      hasHardFailure = true;
      findings.push({
        findingId: `cmp-rpo-${completion.completionId}`,
        code: 'rpo_objective_not_met',
        category: 'completion',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message:
          scopedRpo.length === 0
            ? 'RPO assessment did not cover any target dataset for this exercise.'
            : `RPO objective breached or unverified for: ${rpoBad.map((r) => r.datasetId).join(', ')}.`,
        recommendedAction: 'Refresh verified backups and re-run RPO assessment.',
      });
    }
    if (!rtoCompliant) {
      hasHardFailure = true;
      findings.push({
        findingId: `cmp-rto-${completion.completionId}`,
        code: 'rto_objective_not_met',
        category: 'completion',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message:
          scopedRto.length === 0
            ? 'RTO assessment did not cover any target dataset for this exercise.'
            : `RTO objective breached/unverified against target ${exercise.requiredObjectives.maxRtoSeconds}s.`,
        recommendedAction: 'Profile restoration time and record a passing measured restoration.',
      });
    }
  } else if (policy.requireRpoRtoAssessment) {
    hasMissingEvidence = true;
    findings.push({
      findingId: `cmp-norporto-${completion.completionId}`,
      code: 'missing_rpo_rto_assessment',
      category: 'completion',
      severity: 'high',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: 'Required ISSUE-547 RPO/RTO assessment is missing from completion evidence.',
      recommendedAction: 'Run evaluateRpoRto() over target datasets and attach the result.',
    });
  }

  // 5. Required participant acknowledgements.
  const ackedRoles = new Set(
    completion.participants.filter((p) => p.acknowledged).map((p) => p.role),
  );
  const missingParticipantRoles = exercise.requiredParticipantRoles.filter(
    (role) => !ackedRoles.has(role),
  );
  if (missingParticipantRoles.length > 0) {
    hasMissingEvidence = true;
    findings.push({
      findingId: `cmp-part-${completion.completionId}`,
      code: 'missing_participant_acknowledgement',
      category: 'completion',
      severity: 'medium',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: `Missing acknowledged participation from role(s): ${missingParticipantRoles.join(', ')}.`,
      recommendedAction: 'Collect acknowledgement timestamps from all required participant roles.',
    });
  }

  // 6. Required evidence references.
  const missingEvidenceKinds = exercise.expectedEvidenceKinds.filter(
    (kind) => !evidenceKindsPresent.has(kind),
  );
  if (missingEvidenceKinds.length > 0) {
    hasMissingEvidence = true;
    findings.push({
      findingId: `cmp-ev-${completion.completionId}`,
      code: 'missing_evidence_reference',
      category: 'completion',
      severity: 'medium',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: `Missing required completion evidence kind(s): ${missingEvidenceKinds.join(', ')}.`,
      recommendedAction: 'Attach references for all missing evidence categories.',
    });
  }

  // 7. Documented findings and ISSUE-549 remediation linkage for failures.
  const failureOccurred =
    completion.executionStatus === 'failed' ||
    completion.drillResult?.status === 'failed' ||
    completion.drillResult?.status === 'blocked_safety' ||
    validationPassed === false ||
    rpoCompliant === false ||
    rtoCompliant === false;

  if (failureOccurred && completion.documentedFindings.length === 0) {
    hasMissingEvidence = true;
    findings.push({
      findingId: `cmp-doc-${completion.completionId}`,
      code: 'missing_documented_findings',
      category: 'completion',
      severity: 'medium',
      exerciseId: exercise.exerciseId,
      scheduleId: completion.scheduleId,
      message: 'Exercise encountered failures or objective breaches without documented findings.',
      recommendedAction: 'Record a concise summary of observed failures and root causes.',
    });
  }

  let remediationLinked: boolean | null = null;
  if (failureOccurred && policy.requireRemediationForFailures) {
    const linkedIds = new Set<string>([
      ...completion.remediationIds.filter((id) => Boolean(id.trim())),
      ...completion.remediationRecords.map((r) => r.remediationId),
    ]);
    remediationLinked = linkedIds.size > 0;
    if (!remediationLinked) {
      hasMissingEvidence = true;
      findings.push({
        findingId: `cmp-rem-${completion.completionId}`,
        code: 'missing_remediation_reference',
        category: 'completion',
        severity: 'high',
        exerciseId: exercise.exerciseId,
        scheduleId: completion.scheduleId,
        message: 'Failed exercise lacks linked ISSUE-549 remediation references.',
        recommendedAction: 'Create a DrillRemediationRecord and link its remediationId.',
      });
    } else {
      const unresolvedCritical = completion.remediationRecords.filter(
        (r) =>
          r.severity === 'critical' &&
          r.status !== 'verified' &&
          r.status !== 'closed' &&
          r.status !== 'rejected',
      );
      if (unresolvedCritical.length > 0) {
        findings.push({
          findingId: `cmp-remopen-${completion.completionId}`,
          code: 'unresolved_critical_remediation',
          category: 'completion',
          severity: 'high',
          exerciseId: exercise.exerciseId,
          scheduleId: completion.scheduleId,
          message: `Linked critical remediation(s) remain unresolved: ${unresolvedCritical.map((r) => r.remediationId).join(', ')}.`,
          recommendedAction: 'Track linked remediations through verification via follow-up drill.',
        });
      }
    }
  }

  let status: CompletionVerificationStatus;
  if (!executed) {
    status = 'executed_unverified';
  } else if (hasHardFailure) {
    status = 'failed_verification';
  } else if (hasMissingEvidence) {
    status = 'incomplete_evidence';
  } else {
    status = 'verified_compliant';
  }

  return {
    completionId: completion.completionId,
    scheduleId: completion.scheduleId,
    exerciseId: exercise.exerciseId,
    verifiedAt: options.verifiedAt,
    status,
    executed,
    verifiedCompliant: status === 'verified_compliant',
    validationPassed,
    rpoCompliant,
    rtoCompliant,
    remediationLinked,
    missingEvidenceKinds,
    missingParticipantRoles,
    findings,
  };
}