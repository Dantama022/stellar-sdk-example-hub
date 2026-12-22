import { ContributingFactor, ReconstructedTimeline } from './types';

export interface ContributingFactorOptions {
  delayedDetectionThresholdMs?: number;
}

/**
 * Identifies contributing conditions (repeated failures, delayed detection,
 * missing controls, policy version correlations) separately from direct root
 * causes, explicitly avoiding conflating correlation with causation.
 */
export function analyzeContributingFactors(
  timeline: ReconstructedTimeline,
  options: ContributingFactorOptions = {},
): ContributingFactor[] {
  const delayThresholdMs = options.delayedDetectionThresholdMs ?? 5 * 60 * 1000;
  const factors: ContributingFactor[] = [];
  let seq = 0;

  const nextId = () => {
    seq += 1;
    return `cf-${String(seq).padStart(3, '0')}`;
  };

  // 1. Repeated workflow failures
  const failedWorkflowEvents = timeline.events.filter(
    (e) => e.sourceKind === 'workflow_event' && e.outcome === 'failed',
  );
  if (failedWorkflowEvents.length >= 2) {
    factors.push({
      factorId: nextId(),
      kind: 'repeated_failure',
      description: `Detected ${failedWorkflowEvents.length} repeated workflow failure events during incident window.`,
      evidenceRefs: Array.from(new Set(failedWorkflowEvents.flatMap((e) => e.evidenceRefs))),
      isDirectCause: false,
      correlationNote: 'Repeated failure frequency contributed to operational backlog.',
    });
  }

  // 2. Delayed detection / escalation
  const firstFailure = timeline.events.find((e) => e.outcome === 'failed' || e.outcome === 'bypassed');
  const firstAlert = timeline.events.find((e) => e.sourceKind === 'alert');
  if (firstFailure && firstAlert) {
    const detectionLag =
      Date.parse(firstAlert.occurredAtNormalized) -
      Date.parse(firstFailure.occurredAtNormalized);
    if (detectionLag > delayThresholdMs) {
      factors.push({
        factorId: nextId(),
        kind: 'delayed_detection_or_escalation',
        description: `Detection lag of ${Math.round(detectionLag / 60000)} minute(s) between initial failure (${firstFailure.eventId}) and alert (${firstAlert.eventId}).`,
        evidenceRefs: Array.from(
          new Set([...firstFailure.evidenceRefs, ...firstAlert.evidenceRefs]),
        ),
        isDirectCause: false,
        correlationNote: 'Delayed alerting extended exposure window before responder triage.',
      });
    }
  }

  // 3. Unavailable/missing controls
  const unavailableControls = timeline.events.filter((e) => e.outcome === 'unavailable');
  if (unavailableControls.length > 0) {
    factors.push({
      factorId: nextId(),
      kind: 'missing_control',
      description: `One or more controls were unavailable during execution (${unavailableControls.map((e) => e.controlId ?? e.eventId).join(', ')}).`,
      evidenceRefs: Array.from(new Set(unavailableControls.flatMap((e) => e.evidenceRefs))),
      isDirectCause: false,
      correlationNote: 'Control unavailability reduced defense-in-depth coverage.',
    });
  }

  // 4. Policy version correlation (explicitly marked as correlation, not causation)
  const policyVersions = Array.from(
    new Set(
      timeline.events
        .filter((e) => e.policyId && e.policyVersion)
        .map((e) => `${e.policyId}@${e.policyVersion}`),
    ),
  );
  if (policyVersions.length > 0) {
    factors.push({
      factorId: nextId(),
      kind: 'policy_version_correlation',
      description: `Incident events occurred under policy version(s): ${policyVersions.join(', ')}.`,
      correlatedPolicyVersion: policyVersions.join(', '),
      evidenceRefs: Array.from(
        new Set(
          timeline.events
            .filter((e) => e.policyId && e.policyVersion)
            .flatMap((e) => e.evidenceRefs),
        ),
      ),
      isDirectCause: false,
      correlationNote:
        'Temporal correlation with policy version(s) only; does not establish policy causation without dedicated evidence.',
    });
  }

  return factors;
}
