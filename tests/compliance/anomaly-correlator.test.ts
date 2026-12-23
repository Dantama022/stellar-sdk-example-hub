import {
  buildDefaultCorrelationConfig,
  correlateAnomalies,
} from '../../examples/compliance/anomaly-correlator';
import {
  DEFAULT_ANOMALY_RULES,
  detectAnomalies,
} from '../../examples/compliance/anomaly-detector';
import { createAnomalyFixtures } from '../../examples/compliance/anomaly-fixtures/fixtures';

describe('ISSUE-554 Cross-Service Anomaly Correlator', () => {
  test('groups dependency-linked anomalies while keeping unrelated simultaneous spikes separate', () => {
    const fx = createAnomalyFixtures();
    const detection = detectAnomalies({
      historicalObservations: fx.historicalObservations,
      evaluationObservations: fx.evaluationObservations,
      rules: DEFAULT_ANOMALY_RULES,
      evaluatedAt: fx.evaluatedAt,
    });

    const correlation = correlateAnomalies(
      detection.findings,
      fx.dependencies,
      buildDefaultCorrelationConfig(),
    );

    const multiCandidates = correlation.incidentCandidates.filter((c) => c.isMultiFinding);
    expect(multiCandidates).toHaveLength(1);
    const main = multiCandidates[0];
    expect(main.affectedServices).toContain('compliance-horizon-adapter');
    expect(main.affectedServices).toContain('compliance-audit-ingest');
    expect(main.affectedServices).toContain('compliance-evidence-api');
    expect(main.affectedServices).toContain('compliance-tx-processor');
    expect(main.affectedServices).toContain('compliance-queue-worker');

    // Unrelated report portal spiked at 12:02:15Z (15s from evidence-api) but has no dependency link.
    expect(main.affectedServices).not.toContain('compliance-report-portal');
    expect(correlation.uncorrelatedFindingIds).toHaveLength(1);
    const portalFinding = detection.findings.find(
      (f) => f.serviceId === 'compliance-report-portal',
    )!;
    expect(correlation.uncorrelatedFindingIds).toContain(portalFinding.findingId);

    // Transitive dependency link exists between queue-worker and horizon-adapter.
    expect(
      correlation.relationships.some((r) => r.linkType === 'transitive_dependency'),
    ).toBe(true);
    expect(main.causationDisclaimer).toContain('does not prove causation');
  });
});