import { correlateAnomalies } from '../../examples/compliance/anomaly-correlator';
import {
  DEFAULT_ANOMALY_RULES,
  detectAnomalies,
} from '../../examples/compliance/anomaly-detector';
import { createAnomalyFixtures } from '../../examples/compliance/anomaly-fixtures/fixtures';
import { buildIncidentTimeline } from '../../examples/compliance/incident-timeline';

describe('ISSUE-554 Incident Timeline Reconstruction', () => {
  test('orders entries chronologically, preserves source refs, and tracks recovery observations', () => {
    const fx = createAnomalyFixtures();
    const detection = detectAnomalies({
      historicalObservations: fx.historicalObservations,
      evaluationObservations: fx.evaluationObservations,
      rules: DEFAULT_ANOMALY_RULES,
      evaluatedAt: fx.evaluatedAt,
    });
    const correlation = correlateAnomalies(detection.findings, fx.dependencies);
    const main = correlation.incidentCandidates.find((c) => c.isMultiFinding)!;

    const timeline = buildIncidentTimeline(
      main,
      detection.findings,
      [...fx.historicalObservations, ...fx.evaluationObservations],
      detection.baselines,
    );

    expect(timeline.entries.length).toBeGreaterThan(main.findingIds.length);
    for (let i = 1; i < timeline.entries.length; i += 1) {
      expect(timeline.entries[i].timestampMs).toBeGreaterThanOrEqual(
        timeline.entries[i - 1].timestampMs,
      );
    }
    expect(timeline.entries.every((e) => e.sourceRefs.length > 0)).toBe(true);
    expect(timeline.recoveryObserved).toBe(true);
    expect(timeline.possibleTriggerEntryId).not.toBeNull();
    expect(
      timeline.entries.some((e) => e.entryType === 'service_health_change'),
    ).toBe(true);
  });
});