/**
 * Generates ranked investigation root-cause hypotheses for each correlated
 * incident candidate based on temporal ordering, dependency topology, shared
 * affected services, severity, and supporting vs. contradictory observations.
 *
 * Explicitly frames every hypothesis as an investigation lead, never as proof
 * of causation (ISSUE-554).
 */
import { findDependencyPath, getTransitiveDependencies } from './anomaly-correlator';
import {
  ANOMALY_SEVERITY_RANK,
  AnomalyFinding,
  ConfidenceLevel,
  IncidentCandidate,
  IncidentTimeline,
  RootCauseHypothesis,
  ServiceDependencyEdge,
  TelemetryObservation,
  parseAnomalyTimestampMs,
  roundAnomalyNumber,
} from './anomaly-types';

const CAUSATION_NOTICE =
  'Hypothesis ranked from temporal, dependency, and observational signals only; ' +
  'correlation does not prove causation.';

function confidenceBand(score: number): ConfidenceLevel {
  if (score >= 0.7) return 'high';
  if (score >= 0.45) return 'medium';
  return 'low';
}

export function generateRootCauseHypotheses(
  candidate: IncidentCandidate,
  allFindings: readonly AnomalyFinding[],
  timeline: IncidentTimeline,
  dependencies: readonly ServiceDependencyEdge[],
  allObservations: readonly TelemetryObservation[],
): RootCauseHypothesis[] {
  const findings = allFindings
    .filter((f) => candidate.findingIds.includes(f.findingId))
    .sort((a, b) => a.timestampMs - b.timestampMs || a.findingId.localeCompare(b.findingId));

  if (findings.length === 0) {
    return [];
  }

  const minTimestampMs = findings[0].timestampMs;
  const maxTimestampMs = findings[findings.length - 1].timestampMs;
  const evalWindowStartMs = parseAnomalyTimestampMs(candidate.windowStartUtc) - 60_000;
  const evalWindowEndMs = parseAnomalyTimestampMs(candidate.windowEndUtc) + 60_000;

  // Candidate root services: every affected service plus any shared upstream dependency.
  const suspectServices = new Set<string>(candidate.affectedServices);
  for (const dep of candidate.sharedDependencies) {
    suspectServices.add(dep);
  }

  const rawHypotheses: Array<Omit<RootCauseHypothesis, 'rank'>> = [];

  for (const serviceId of [...suspectServices].sort()) {
    const serviceFindings = findings.filter((f) => f.serviceId === serviceId);
    const otherFindings = findings.filter((f) => f.serviceId !== serviceId);
    const supportingEvidence: string[] = [];
    const contradictoryEvidence: string[] = [];
    const sourceRefs = new Set<string>();

    let score = 0.1; // minimal prior for investigation candidate

    // 1. Temporal ordering score.
    let earliestForSvcMs: number | null = null;
    if (serviceFindings.length > 0) {
      earliestForSvcMs = serviceFindings[0].timestampMs;
      for (const sf of serviceFindings) {
        sf.sourceRefs.forEach((r) => sourceRefs.add(r));
        sourceRefs.add(sf.findingId);
      }

      if (earliestForSvcMs === minTimestampMs) {
        score += 0.25;
        supportingEvidence.push(
          `Earliest anomaly in candidate occurred on "${serviceId}" at ${serviceFindings[0].windowStartUtc}.`,
        );
      } else {
        const lagSec = roundAnomalyNumber((earliestForSvcMs - minTimestampMs) / 1000);
        score -= 0.05;
        contradictoryEvidence.push(
          `Anomaly on "${serviceId}" began ${lagSec}s after the earliest anomaly in this incident candidate.`,
        );
      }
    } else {
      // Shared dependency with no anomaly emitted itself — check health probe observations.
      const probeObs = allObservations.filter(
        (o) =>
          o.serviceId === serviceId &&
          o.metricName === 'dependency.health' &&
          o.timestampMs >= evalWindowStartMs &&
          o.timestampMs <= evalWindowEndMs,
      );
      if (probeObs.length > 0 && probeObs.every((o) => o.value === 1)) {
        score -= 0.15;
        contradictoryEvidence.push(
          `Upstream dependency "${serviceId}" reported healthy status (1) throughout the incident window.`,
        );
        probeObs.forEach((p) => sourceRefs.add(p.sourceRef));
      } else {
        contradictoryEvidence.push(
          `No direct anomaly observation was recorded for "${serviceId}" during the incident window.`,
        );
      }
    }

    // 2. Dependency reachability to other affected services.
    const otherAffectedServices = [...new Set(otherFindings.map((f) => f.serviceId))].sort();
    const downstreamDependents: string[] = [];
    const unrelatedAffected: string[] = [];

    for (const otherSvc of otherAffectedServices) {
      const path = findDependencyPath(otherSvc, serviceId, dependencies);
      if (path) {
        downstreamDependents.push(otherSvc);
      } else {
        unrelatedAffected.push(otherSvc);
      }
    }

    if (otherAffectedServices.length > 0 && downstreamDependents.length > 0) {
      const coverageRatio = downstreamDependents.length / otherAffectedServices.length;
      score += roundAnomalyNumber(0.35 * coverageRatio, 3);
      supportingEvidence.push(
        `${downstreamDependents.length}/${otherAffectedServices.length} other affected service(s) depend directly or transitively on "${serviceId}": ${downstreamDependents.join(', ')}.`,
      );
    }

    if (unrelatedAffected.length > 0) {
      contradictoryEvidence.push(
        `Affected service(s) have no dependency path to "${serviceId}": ${unrelatedAffected.join(', ')}.`,
      );
    }

    // 3. Shared affected-service & anomaly-severity signal.
    if (serviceFindings.length > 0) {
      const highest = [...serviceFindings].sort(
        (a, b) => ANOMALY_SEVERITY_RANK[a.severity] - ANOMALY_SEVERITY_RANK[b.severity],
      )[0];
      if (highest.severity === 'critical') {
        score += 0.2;
        supportingEvidence.push(
          `Service "${serviceId}" exhibited critical severity finding "${highest.findingId}" (${highest.pattern}).`,
        );
      } else if (highest.severity === 'high') {
        score += 0.12;
        supportingEvidence.push(
          `Service "${serviceId}" exhibited high severity finding "${highest.findingId}" (${highest.pattern}).`,
        );
      } else {
        score += 0.05;
      }

      if (highest.pattern === 'dependency_degradation' || highest.pattern === 'availability_change') {
        score += 0.1;
        supportingEvidence.push(
          `Direct service health/dependency degradation observed on "${serviceId}".`,
        );
      }
    }

    // 4. Recovery sequence alignment check.
    const svcRecovery = timeline.entries.find(
      (e) => e.entryType === 'recovery_observation' && e.serviceId === serviceId,
    );
    const otherRecovery = timeline.entries.find(
      (e) => e.entryType === 'recovery_observation' && e.serviceId !== serviceId,
    );
    if (svcRecovery && otherRecovery) {
      if (svcRecovery.timestampMs <= otherRecovery.timestampMs) {
        score += 0.08;
        supportingEvidence.push(
          `Recovery on "${serviceId}" (${svcRecovery.timestampUtc}) preceded downstream recovery (${otherRecovery.serviceId} at ${otherRecovery.timestampUtc}).`,
        );
        svcRecovery.sourceRefs.forEach((r) => sourceRefs.add(r));
      } else {
        contradictoryEvidence.push(
          `Downstream service "${otherRecovery.serviceId}" appeared to recover before "${serviceId}".`,
        );
      }
    }

    // Check if service depends on another affected service that failed earlier.
    const upstreamDeps = getTransitiveDependencies(serviceId, dependencies);
    const earlierAffectedUpstream = otherFindings.find(
      (f) =>
        upstreamDeps.has(f.serviceId) &&
        earliestForSvcMs !== null &&
        f.timestampMs <= earliestForSvcMs,
    );
    if (earlierAffectedUpstream) {
      score -= 0.15;
      contradictoryEvidence.push(
        `Upstream dependency "${earlierAffectedUpstream.serviceId}" experienced an earlier/simultaneous anomaly (${earlierAffectedUpstream.findingId}).`,
      );
    }

    const boundedScore = Math.max(0.05, Math.min(0.95, roundAnomalyNumber(score, 2)));
    const confidenceLevel = confidenceBand(boundedScore);

    const title =
      downstreamDependents.length > 0
        ? `Potential upstream impact originating from "${serviceId}"`
        : `Localized issue affecting "${serviceId}"`;

    const spanSec = roundAnomalyNumber((maxTimestampMs - minTimestampMs) / 1000);
    const confidenceExplanation =
      `Confidence=${boundedScore} (${confidenceLevel}) from ${supportingEvidence.length} supporting ` +
      `and ${contradictoryEvidence.length} contradictory signal(s) across a ${spanSec}s candidate span. ` +
      `Capped below 1.00 because telemetry correlation cannot prove causation.`;

    rawHypotheses.push({
      hypothesisId: `hyp-${candidate.candidateId}-${serviceId}`,
      candidateId: candidate.candidateId,
      suspectedServiceId: serviceId,
      title,
      confidenceScore: boundedScore,
      confidenceLevel,
      supportingEvidence,
      contradictoryEvidence,
      confidenceExplanation,
      sourceRefs: [...sourceRefs].sort(),
      causationNotice: CAUSATION_NOTICE,
    });
  }

  rawHypotheses.sort(
    (a, b) =>
      b.confidenceScore - a.confidenceScore || a.hypothesisId.localeCompare(b.hypothesisId),
  );

  return rawHypotheses.map((h, idx) => ({
    ...h,
    rank: idx + 1,
  }));
}