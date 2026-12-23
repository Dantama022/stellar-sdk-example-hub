import {
  IncidentConsolidationError,
  consolidateDuplicateIncidents,
} from '../../examples/compliance/incident-consolidator';
import {
  buildIncidentCorrelationReport,
  formatIncidentCorrelationReportJson,
  formatIncidentCorrelationReportText,
} from '../../examples/compliance/incident-correlation-report';
import { createIncidentFixtures } from '../../examples/compliance/incident-fixtures/fixtures';

describe('ISSUE-555 Incident Consolidator & Correlation Report', () => {
  test('rejects unauthorized consolidation and preserves original IDs/history when authorized', () => {
    const fx = createIncidentFixtures();

    expect(() =>
      consolidateDuplicateIncidents(
        fx.incidents,
        [],
        'inc-2026-001',
        'inc-2026-002',
        {
          decisionId: 'c-bad',
          authorizedBy: 'viewer-1',
          authorizerRole: 'viewer',
          decidedAtUtc: '2026-12-22T12:10:00.000Z',
          reason: 'Unauthorized attempt',
        },
      ),
    ).toThrow(IncidentConsolidationError);

    const res = consolidateDuplicateIncidents(
      fx.incidents,
      [],
      'inc-2026-001',
      'inc-2026-002',
      {
        decisionId: 'c-001',
        authorizedBy: 'alice-ic',
        authorizerRole: 'incident_commander',
        decidedAtUtc: '2026-12-22T12:10:00.000Z',
        reason: 'Confirmed identical incident.',
      },
    );

    expect(res.survivor.severity).toBe('critical'); // escalated from P1 duplicate
    expect(res.survivor.consolidatedFromIncidentIds).toContain('inc-2026-002');
    expect(res.survivor.signalRefs).toHaveLength(2);
    expect(res.survivor.preservedSourceHistory['inc-2026-002']).toHaveLength(1);
    expect(res.consolidatedRecord.incidentId).toBe('inc-2026-002');
    expect(res.consolidatedRecord.consolidatedIntoIncidentId).toBe('inc-2026-001');
    expect(res.decision.conflicts.some((c) => c.type === 'ownership_conflict')).toBe(true);

    const report = buildIncidentCorrelationReport({
      reportId: 'icr-test-1',
      generatedAt: fx.generatedAt,
      incidents: res.incidents,
      proposedDuplicateCandidates: [],
      relationships: res.relationships,
      consolidations: [res.decision],
    });
    expect(report.independentIncidentIds).toContain('inc-2026-004');
    expect(formatIncidentCorrelationReportText(report)).toContain('Confirmed Consolidations:');
    expect(JSON.parse(formatIncidentCorrelationReportJson(report)).consolidationHistory).toHaveLength(1);
  });
});