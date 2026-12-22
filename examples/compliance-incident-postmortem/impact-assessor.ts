import {
  ControlEffectivenessSummary,
  ImpactAssessment,
  ImpactFinding,
  ReconstructedTimeline,
} from './types';

export const LEDGER_IMPACT_DISCLAIMER =
  'Impact assessment reflects application-level workflow, evidence, and operational records only. It does not invent financial losses or assert Stellar ledger-level effects without verified ledger evidence.';

export interface AssessImpactOptions {
  estimatedOperationalDisruption?: string;
  remediationEffortHours?: number;
}

/**
 * Assesses incident impact across structured dimensions, strictly separating
 * confirmed facts from estimates and flagging insufficient evidence.
 */
export function assessImpact(
  timeline: ReconstructedTimeline,
  controlSummary: ControlEffectivenessSummary,
  options: AssessImpactOptions = {},
): ImpactAssessment {
  const findings: ImpactFinding[] = [];

  const workflowIds = Array.from(
    new Set(timeline.events.map((e) => e.workflowId).filter((w): w is string => Boolean(w))),
  );

  findings.push({
    dimension: 'affected_workflows',
    certainty: workflowIds.length > 0 ? 'confirmed' : 'insufficient_evidence',
    summary:
      workflowIds.length > 0
        ? `${workflowIds.length} unique application workflow(s) observed in incident timeline: [${workflowIds.join(', ')}].`
        : 'No workflow identifiers recorded in timeline events.',
    methodology: 'Distinct count of workflowId values across deduplicated timeline events.',
    dataSources: timeline.events.filter((e) => e.workflowId).map((e) => e.sourceRecordId),
    insufficientEvidenceNote:
      workflowIds.length === 0 ? 'Timeline events lacked workflowId attributes.' : undefined,
  });

  const failedWorkflowEvents = timeline.events.filter(
    (e) => e.sourceKind === 'workflow_event' && e.outcome === 'failed',
  );
  findings.push({
    dimension: 'processing_delay_or_failure',
    certainty: failedWorkflowEvents.length > 0 ? 'confirmed' : 'insufficient_evidence',
    summary:
      failedWorkflowEvents.length > 0
        ? `${failedWorkflowEvents.length} failed workflow processing event(s) confirmed.`
        : 'No confirmed workflow processing failures recorded.',
    methodology: 'Count of workflow_event records with outcome = failed.',
    dataSources: failedWorkflowEvents.map((e) => e.sourceRecordId),
  });

  findings.push({
    dimension: 'evidence_availability',
    certainty: timeline.missingIntervals.length > 0 || controlSummary.insufficientEvidence > 0
      ? 'confirmed'
      : 'confirmed',
    summary:
      timeline.missingIntervals.length > 0 || controlSummary.insufficientEvidence > 0
        ? `Detected ${timeline.missingIntervals.length} missing timeline interval(s) and ${controlSummary.insufficientEvidence} control(s) with insufficient evidence.`
        : 'All expected timeline intervals and control evidence references were available.',
    methodology: 'Timeline gap analysis combined with control evidence completeness check.',
    dataSources: timeline.events.map((e) => e.sourceRecordId),
  });

  findings.push({
    dimension: 'policy_enforcement_impact',
    certainty: controlSummary.failed + controlSummary.bypassed > 0 ? 'confirmed' : 'estimated',
    summary: `${controlSummary.failed} control(s) failed, ${controlSummary.bypassed} bypassed, ${controlSummary.operatedCorrectly} operated correctly.`,
    methodology: 'Aggregation of ControlFailureFinding statuses.',
    dataSources: controlSummary.findings.flatMap((f) => f.evidenceRefs),
  });

  findings.push({
    dimension: 'operational_disruption',
    certainty: options.estimatedOperationalDisruption ? 'estimated' : 'insufficient_evidence',
    summary:
      options.estimatedOperationalDisruption ??
      'Operational disruption magnitude could not be quantified from available records.',
    methodology: 'Operator-supplied operational estimate based on responder triage duration.',
    dataSources: timeline.events.filter((e) => e.sourceKind === 'remediation').map((e) => e.sourceRecordId),
    insufficientEvidenceNote: options.estimatedOperationalDisruption
      ? undefined
      : 'No operational disruption estimate provided.',
  });

  findings.push({
    dimension: 'remediation_effort',
    certainty: typeof options.remediationEffortHours === 'number' ? 'estimated' : 'insufficient_evidence',
    summary:
      typeof options.remediationEffortHours === 'number'
        ? `Estimated ${options.remediationEffortHours} person-hour(s) of remediation and verification effort.`
        : 'Remediation effort hours not recorded.',
    methodology: 'Responder time estimate across investigation, remediation, and verification.',
    dataSources: timeline.events.filter((e) => e.sourceKind === 'remediation').map((e) => e.sourceRecordId),
  });

  return {
    findings,
    confirmedCount: findings.filter((f) => f.certainty === 'confirmed').length,
    estimatedCount: findings.filter((f) => f.certainty === 'estimated').length,
    insufficientEvidenceCount: findings.filter((f) => f.certainty === 'insufficient_evidence').length,
    ledgerImpactDisclaimer: LEDGER_IMPACT_DISCLAIMER,
  };
}
