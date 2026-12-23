import {
  createIncidentFromSignals,
  normalizeIncidentSignal,
} from '../../examples/compliance/incident-normalizer';

describe('ISSUE-555 Incident Signal Normalizer', () => {
  test('normalizes valid signals without losing raw metadata and creates IncidentRecord', () => {
    const res = normalizeIncidentSignal({
      signalId: 'sig-001',
      sourceSystem: 'pager',
      severity: 'P1',
      category: 'latency anomaly',
      serviceIds: ['Compliance_Evidence_API'],
      timestamp: '2026-12-22T13:00:00+01:00',
      title: 'API Latency Alert',
      metadata: { runbookUrl: 'local://runbooks/api' },
    });

    expect(res.valid).toBe(true);
    expect(res.signal?.severity).toBe('critical');
    expect(res.signal?.category).toBe('latency_performance');
    expect(res.signal?.serviceIds).toEqual(['compliance-evidence-api']);
    expect(res.signal?.timestampUtc).toBe('2026-12-22T12:00:00.000Z');
    expect(res.signal?.rawSeverity).toBe('P1');
    expect(res.signal?.metadata.runbookUrl).toBe('local://runbooks/api');
    expect(res.signal?.transformations.length).toBeGreaterThan(0);

    const inc = createIncidentFromSignals({
      incidentId: 'inc-norm-1',
      title: 'Evidence API Latency',
      signals: [res.signal!],
      createdBy: 'bot',
    });
    expect(inc.status).toBe('open');
    expect(inc.history).toHaveLength(1);
  });

  test('rejects malformed signals with actionable errors', () => {
    const res = normalizeIncidentSignal({
      signalId: '',
      sourceSystem: '',
      severity: 'catastrophic',
      category: '',
      serviceIds: [],
      timestamp: '2026-12-22 12:00:00',
      title: '',
    });

    expect(res.valid).toBe(false);
    const fields = res.errors.map((e) => e.field);
    expect(fields).toContain('signalId');
    expect(fields).toContain('severity');
    expect(fields).toContain('serviceIds');
    expect(fields).toContain('timestamp');
    expect(fields).toContain('title');
  });
});