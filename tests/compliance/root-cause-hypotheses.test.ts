import { DEFAULT_ANOMALY_RULES } from '../../examples/compliance/anomaly-detector';
import { createAnomalyFixtures } from '../../examples/compliance/anomaly-fixtures/fixtures';
import {
  buildAnomalyInvestigationReport,
  formatAnomalyReportJson,
  formatAnomalyReportText,
} from '../../examples/compliance/anomaly-investigation-report';

describe('ISSUE-554 Root-Cause Hypotheses & Investigation Report', () => {
  test('ranks upstream degrading dependency first, cites evidence, avoids causal claims, and produces reproducible reports', () => {
    const fx = createAnomalyFixtures();
    const report1 = buildAnomalyInvestigationReport({
      reportId: 'air-test-1',
      generatedAt: fx.evaluatedAt,
      historicalObservations: fx.historicalObservations,
      evaluationObservations: fx.evaluationObservations,
      rules: DEFAULT_ANOMALY_RULES,
      dependencies: fx.dependencies,
    });
    const report2 = buildAnomalyInvestigationReport({
      reportId: 'air-test-1',
      generatedAt: fx.evaluatedAt,
      historicalObservations: fx.historicalObservations,
      evaluationObservations: fx.evaluationObservations,
      rules: DEFAULT_ANOMALY_RULES,
      dependencies: fx.dependencies,
    });

    expect(report1).toEqual(report2);

    const main = report1.incidentCandidates.find((c) => c.isMultiFinding)!;
    const hyps = report1.hypothesesByIncident[main.candidateId];
    expect(hyps.length).toBeGreaterThan(0);
    expect(hyps[0].rank).toBe(1);
    expect(hyps[0].suspectedServiceId).toBe('compliance-horizon-adapter');
    expect(hyps[0].confidenceLevel).toBe('high');
    expect(hyps[0].confidenceScore).toBeLessThan(1);
    expect(hyps[0].supportingEvidence.length).toBeGreaterThan(0);
    expect(hyps[0].causationNotice).toContain('does not prove causation');

    const text = formatAnomalyReportText(report1);
    expect(text).toContain('Telemetry Anomaly Investigation Report:');
    expect(text).toContain('not proof of causation');
    expect(text).toContain('compliance-horizon-adapter');

    const parsed = JSON.parse(formatAnomalyReportJson(report1));
    expect(parsed.incidentSummary.incidentCandidateCount).toBe(2);
    expect(parsed.incidentSummary.uncorrelatedAnomalyCount).toBe(1);
  });
});