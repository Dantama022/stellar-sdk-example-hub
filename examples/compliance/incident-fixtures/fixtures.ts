/**
 * Deterministic local fixtures built partially from ISSUE-554 AnomalyFinding
 * records, covering confirmed duplicates, related incidents sharing a
 * dependency, and an unrelated concurrent incident (ISSUE-555).
 */
import { DEFAULT_ANOMALY_RULES, detectAnomalies } from '../anomaly-detector';
import { createAnomalyFixtures } from '../anomaly-fixtures/fixtures';
import {
  createIncidentFromSignals,
  normalizeIncidentSignal,
  signalFromAnomalyFinding,
} from '../incident-normalizer';
import { IncidentRecord } from '../incident-types';

export interface IncidentFixtureSet {
  generatedAt: string;
  incidents: IncidentRecord[];
}

export function createIncidentFixtures(): IncidentFixtureSet {
  const anomalyFx = createAnomalyFixtures();
  const detection = detectAnomalies({
    historicalObservations: anomalyFx.historicalObservations,
    evaluationObservations: anomalyFx.evaluationObservations,
    rules: DEFAULT_ANOMALY_RULES,
    evaluatedAt: anomalyFx.evaluatedAt,
  });

  const apiLatencyFinding = detection.findings.find(
    (f) => f.serviceId === 'compliance-evidence-api' && f.pattern === 'latency_anomaly',
  )!;
  const ingestDelayFinding = detection.findings.find(
    (f) => f.serviceId === 'compliance-audit-ingest' && f.pattern === 'processing_delay_spike',
  )!;
  const portalLatencyFinding = detection.findings.find(
    (f) => f.serviceId === 'compliance-report-portal',
  )!;

  // Duplicate pair: both describe compliance-evidence-api latency spike sharing a dependency.
  const incApiPrimary = createIncidentFromSignals({
    incidentId: 'inc-2026-001',
    title: 'Evidence API p99 latency spike',
    signals: [
      signalFromAnomalyFinding(apiLatencyFinding, {
        dependencies: ['compliance-horizon-adapter'],
      }),
    ],
    owner: 'alice-ic',
    createdBy: 'triage-bot',
  });

  const manualDupSignal = normalizeIncidentSignal({
    signalId: 'alert-ev-api-lat-002',
    sourceSystem: 'synthetic-pager',
    severity: 'P1',
    category: 'latency_performance',
    serviceIds: ['Compliance_Evidence_API'],
    timestamp: '2026-12-22T12:03:00.000Z',
    title: 'Evidence API high response latency alert',
    description: 'Manual alert triggered on elevated evidence retrieval p99 latency.',
    dependencies: ['compliance-horizon-adapter'],
  }).signal!;

  const incApiDuplicate = createIncidentFromSignals({
    incidentId: 'inc-2026-002',
    title: 'Evidence API slow responses (pager alert)',
    signals: [manualDupSignal],
    owner: 'bob-oncall',
    createdBy: 'pager-intake',
  });

  // Related incident: different service & category, but shares upstream dependency.
  const incIngestRelated = createIncidentFromSignals({
    incidentId: 'inc-2026-003',
    title: 'Audit ingestion processing delay spike',
    signals: [
      signalFromAnomalyFinding(ingestDelayFinding, {
        dependencies: ['compliance-horizon-adapter'],
      }),
    ],
    owner: 'carol-sre',
    createdBy: 'triage-bot',
  });

  // Unrelated incident at almost the exact same time (must stay independent).
  const incPortalUnrelated = createIncidentFromSignals({
    incidentId: 'inc-2026-004',
    title: 'Report portal latency spike',
    signals: [signalFromAnomalyFinding(portalLatencyFinding)],
    owner: null,
    createdBy: 'triage-bot',
  });

  return {
    generatedAt: '2026-12-22T12:15:00.000Z',
    incidents: [incApiPrimary, incApiDuplicate, incIngestRelated, incPortalUnrelated],
  };
}