/**
 * Builds deterministic JSON and readable terminal investigation reports
 * summarizing baselines, insufficient-data warnings, anomalies, correlations,
 * reconstructed timelines, ranked hypotheses, unresolved questions, and
 * suggested investigation steps (ISSUE-554).
 */
import { buildDefaultCorrelationConfig, correlateAnomalies } from './anomaly-correlator';
import { detectAnomalies } from './anomaly-detector';
import {
  ANOMALY_INVESTIGATION_DISCLAIMER,
  AnomalyInvestigationReport,
  AnomalyRule,
  CorrelationConfig,
  IncidentTimeline,
  RootCauseHypothesis,
  ServiceDependencyEdge,
  TelemetryObservation,
} from './anomaly-types';
import { buildIncidentTimeline } from './incident-timeline';
import { generateRootCauseHypotheses } from './root-cause-hypotheses';

export interface BuildInvestigationReportInput {
  reportId: string;
  generatedAt: string;
  historicalObservations: readonly TelemetryObservation[];
  evaluationObservations: readonly TelemetryObservation[];
  rules: readonly AnomalyRule[];
  dependencies: readonly ServiceDependencyEdge[];
  correlationConfig?: CorrelationConfig;
}

export function buildAnomalyInvestigationReport(
  input: BuildInvestigationReportInput,
): AnomalyInvestigationReport {
  const detection = detectAnomalies({
    historicalObservations: input.historicalObservations,
    evaluationObservations: input.evaluationObservations,
    rules: input.rules,
    evaluatedAt: input.generatedAt,
  });

  const correlation = correlateAnomalies(
    detection.findings,
    input.dependencies,
    input.correlationConfig ?? buildDefaultCorrelationConfig(),
  );

  const combinedObservations = [
    ...input.historicalObservations,
    ...input.evaluationObservations,
  ];

  const timelines: IncidentTimeline[] = [];
  const hypothesesByIncident: Record<string, RootCauseHypothesis[]> = {};

  for (const candidate of correlation.incidentCandidates) {
    const timeline = buildIncidentTimeline(
      candidate,
      detection.findings,
      combinedObservations,
      detection.baselines,
    );
    timelines.push(timeline);
    hypothesesByIncident[candidate.candidateId] = generateRootCauseHypotheses(
      candidate,
      detection.findings,
      timeline,
      input.dependencies,
      combinedObservations,
    );
  }

  const orderedEval = [...input.evaluationObservations].sort(
    (a, b) => a.timestampMs - b.timestampMs,
  );
  const affectedServices = [
    ...new Set(detection.findings.map((f) => f.serviceId)),
  ].sort();

  const evidenceRefs = new Set<string>();
  for (const f of detection.findings) {
    f.sourceRefs.forEach((r) => evidenceRefs.add(r));
    evidenceRefs.add(f.findingId);
  }

  const unresolvedQuestions: string[] = [];
  for (const ins of detection.insufficientData) {
    unresolvedQuestions.push(
      `Insufficient historical baseline for ${ins.serviceId}/${ins.metricName} (${ins.sampleCount}/${ins.requiredMinSamples} samples).`,
    );
  }
  const missingIntervals = detection.findings.filter((f) => f.pattern === 'irregular_interval');
  for (const gap of missingIntervals) {
    unresolvedQuestions.push(
      `Telemetry gap on ${gap.serviceId}/${gap.metricName} (${gap.windowStartUtc} -> ${gap.windowEndUtc}) obscures exact failure timing.`,
    );
  }
  for (const cand of correlation.incidentCandidates) {
    const top = hypothesesByIncident[cand.candidateId]?.[0];
    if (top && top.confidenceLevel === 'low') {
      unresolvedQuestions.push(
        `Top hypothesis for "${cand.candidateId}" has low confidence (${top.confidenceScore}); collect additional traces or logs.`,
      );
    }
    if (top && top.contradictoryEvidence.length > 0) {
      unresolvedQuestions.push(
        `Investigate contradictory evidence for "${cand.candidateId}": ${top.contradictoryEvidence[0]}`,
      );
    }
  }

  const steps = new Set<string>();
  for (const cand of correlation.incidentCandidates) {
    const top = hypothesesByIncident[cand.candidateId]?.[0];
    if (top) {
      steps.add(
        `Inspect logs and dependency probe telemetry for "${top.suspectedServiceId}" (top hypothesis for ${cand.candidateId}, confidence=${top.confidenceScore}).`,
      );
    }
  }
  if (missingIntervals.length > 0) {
    steps.add('Audit collector scrape uptime and ingestion retries covering reported missing intervals.');
  }
  if (detection.insufficientData.length > 0) {
    steps.add('Accumulate additional baseline samples before enabling statistical anomaly alerts on sparse series.');
  }
  steps.add('Confirm causal root cause independently via request traces, deployment history, or change logs before remediation.');

  const limitations = [
    'Analysis uses deterministic statistical and rule-based thresholds without machine-learning models.',
    'Temporal and dependency correlation highlights investigation candidates and never proves causation.',
    'Evaluation runs offline on local synthetic observations without live Stellar network or external APM data.',
  ];

  return {
    reportId: input.reportId,
    generatedAt: input.generatedAt,
    evaluationWindow: {
      startUtc: orderedEval[0]?.timestampUtc ?? null,
      endUtc: orderedEval[orderedEval.length - 1]?.timestampUtc ?? null,
    },
    incidentSummary: {
      totalHistoricalObservations: input.historicalObservations.length,
      totalEvaluationObservations: input.evaluationObservations.length,
      baselineCount: detection.baselines.length,
      insufficientBaselineCount: detection.insufficientData.length,
      anomalyCount: detection.findings.length,
      relationshipCount: correlation.relationships.length,
      incidentCandidateCount: correlation.incidentCandidates.length,
      uncorrelatedAnomalyCount: correlation.uncorrelatedFindingIds.length,
    },
    affectedServices,
    baselines: detection.baselines,
    insufficientDataSeries: detection.insufficientData,
    detectedAnomalies: detection.findings,
    correlatedRelationships: correlation.relationships,
    incidentCandidates: correlation.incidentCandidates,
    timelines,
    hypothesesByIncident,
    evidenceReferences: [...evidenceRefs].sort(),
    unresolvedQuestions,
    suggestedInvestigationSteps: [...steps],
    limitations,
    disclaimer: ANOMALY_INVESTIGATION_DISCLAIMER,
  };
}

export function formatAnomalyReportJson(report: AnomalyInvestigationReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatAnomalyReportText(report: AnomalyInvestigationReport): string {
  const s = report.incidentSummary;
  const lines: string[] = [
    `Telemetry Anomaly Investigation Report: ${report.reportId}`,
    `Generated At: ${report.generatedAt}`,
    `Evaluation Window: ${report.evaluationWindow.startUtc ?? 'n/a'} -> ${report.evaluationWindow.endUtc ?? 'n/a'}`,
    `Summary: baselines=${s.baselineCount} (insufficient=${s.insufficientBaselineCount}), anomalies=${s.anomalyCount}, relationships=${s.relationshipCount}, incidentCandidates=${s.incidentCandidateCount}, uncorrelated=${s.uncorrelatedAnomalyCount}`,
    `Affected Services: ${report.affectedServices.join(', ') || 'none'}`,
  ];

  if (report.insufficientDataSeries.length > 0) {
    lines.push('Insufficient Baseline Data:');
    for (const item of report.insufficientDataSeries) {
      lines.push(`  - ${item.serviceId}/${item.metricName}: ${item.reason}`);
    }
  }

  for (const cand of report.incidentCandidates) {
    lines.push('');
    lines.push(`Incident Candidate ${cand.candidateId} [${cand.highestSeverity}]: ${cand.summary}`);
    const timeline = report.timelines.find((t) => t.candidateId === cand.candidateId);
    if (timeline) {
      lines.push(
        `  Timeline (${timeline.entries.length} entries, recoveryObserved=${timeline.recoveryObserved}):`,
      );
      if (timeline.possibleTriggerNote) {
        lines.push(`    Trigger lead: ${timeline.possibleTriggerNote}`);
      }
      for (const entry of timeline.entries) {
        lines.push(`    - ${entry.timestampUtc} [${entry.entryType}] ${entry.summary}`);
      }
    }
    const hyps = report.hypothesesByIncident[cand.candidateId] ?? [];
    if (hyps.length > 0) {
      lines.push('  Ranked Root-Cause Hypotheses (not proof of causation):');
      for (const h of hyps.slice(0, 3)) {
        lines.push(
          `    #${h.rank} [${h.confidenceLevel} ${h.confidenceScore}] ${h.title}`,
        );
      }
    }
  }

  if (report.unresolvedQuestions.length > 0) {
    lines.push('');
    lines.push('Unresolved Questions:');
    for (const q of report.unresolvedQuestions) {
      lines.push(`  - ${q}`);
    }
  }

  if (report.suggestedInvestigationSteps.length > 0) {
    lines.push('Suggested Investigation Steps:');
    for (const step of report.suggestedInvestigationSteps) {
      lines.push(`  - ${step}`);
    }
  }

  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}