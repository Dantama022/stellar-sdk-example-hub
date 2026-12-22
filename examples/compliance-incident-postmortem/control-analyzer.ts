import {
  ControlEffectivenessSummary,
  ControlFailureFinding,
  ControlSpecification,
  ControlStatus,
  ReconstructedTimeline,
} from './types';

/**
 * Evaluates expected application-level controls against observed timeline
 * events, identifying failed, bypassed, unavailable, correctly operating, and
 * under-evidenced controls.
 */
export function analyzeControls(
  specifications: ControlSpecification[],
  timeline: ReconstructedTimeline,
): ControlEffectivenessSummary {
  const findings: ControlFailureFinding[] = [];
  let operatedCorrectly = 0;
  let failed = 0;
  let bypassed = 0;
  let unavailable = 0;
  let insufficientEvidence = 0;

  for (const spec of specifications) {
    const relatedEvents = timeline.events.filter((e) => e.controlId === spec.controlId);
    const evidenceRefs = Array.from(new Set(relatedEvents.flatMap((e) => e.evidenceRefs)));

    const missingEvidenceNeeded = (spec.requiredEvidenceRefs ?? []).filter(
      (req) => !evidenceRefs.includes(req),
    );

    let status: ControlStatus;
    let observedBehavior: string;

    if (relatedEvents.length === 0 || missingEvidenceNeeded.length > 0) {
      status = 'insufficient_evidence';
      observedBehavior =
        relatedEvents.length === 0
          ? 'No timeline events recorded for this control.'
          : `Missing required evidence references: ${missingEvidenceNeeded.join(', ')}.`;
      insufficientEvidence += 1;
    } else if (relatedEvents.some((e) => e.outcome === 'bypassed')) {
      status = 'bypassed';
      observedBehavior = 'Control was bypassed in at least one recorded event.';
      bypassed += 1;
    } else if (relatedEvents.some((e) => e.outcome === 'failed')) {
      status = 'failed';
      observedBehavior = 'Control execution failed in at least one recorded event.';
      failed += 1;
    } else if (relatedEvents.some((e) => e.outcome === 'unavailable')) {
      status = 'unavailable';
      observedBehavior = 'Control was unavailable during incident window.';
      unavailable += 1;
    } else {
      status = 'operated_correctly';
      observedBehavior = `Control operated as expected across ${relatedEvents.length} recorded event(s).`;
      operatedCorrectly += 1;
    }

    findings.push({
      controlId: spec.controlId,
      controlName: spec.controlName,
      status,
      expectedBehavior: spec.expectedBehavior,
      observedBehavior,
      policyRefs: [...spec.policyRefs],
      evidenceRefs,
      missingEvidenceNeeded:
        missingEvidenceNeeded.length > 0 ? missingEvidenceNeeded : undefined,
    });
  }

  return {
    totalControlsEvaluated: specifications.length,
    operatedCorrectly,
    failed,
    bypassed,
    unavailable,
    insufficientEvidence,
    findings,
  };
}
