import {
  buildDefaultDuplicateDetectionConfig,
  detectDuplicateIncidentCandidates,
} from '../../examples/compliance/duplicate-incident-detector';
import { createIncidentFixtures } from '../../examples/compliance/incident-fixtures/fixtures';
import {
  createIncidentFromSignals,
  normalizeIncidentSignal,
} from '../../examples/compliance/incident-normalizer';

describe('ISSUE-555 Duplicate Incident Detector', () => {
  test('detects duplicates and shared-dependency pairs with explanations, keeping unrelated separate', () => {
    const fx = createIncidentFixtures();
    const candidates = detectDuplicateIncidentCandidates(
      fx.incidents,
      buildDefaultDuplicateDetectionConfig(),
    );

    const dupPair = candidates.find(
      (c) =>
        c.incidentIds.includes('inc-2026-001') &&
        c.incidentIds.includes('inc-2026-002'),
    );
    expect(dupPair).toBeDefined();
    expect(dupPair?.autoMerged).toBe(false);
    expect(dupPair?.explanation).toContain('shared affected service');
    expect(dupPair?.causationDisclaimer).toContain('do not establish a common root cause');

    // Unrelated report portal incident must not be flagged.
    expect(
      candidates.some((c) => c.incidentIds.includes('inc-2026-004')),
    ).toBe(false);
  });

  test('never proposes duplicates solely from matching titles and close timestamps', () => {
    const sigA = normalizeIncidentSignal({
      signalId: 'u-1',
      sourceSystem: 's1',
      severity: 'high',
      category: 'latency_performance',
      serviceIds: ['svc-alpha'],
      timestamp: '2026-12-22T12:00:00.000Z',
      title: 'Identical Alert Title',
      description: 'Identical description wording.',
    }).signal!;
    const sigB = normalizeIncidentSignal({
      signalId: 'u-2',
      sourceSystem: 's2',
      severity: 'high',
      category: 'queue_backlog',
      serviceIds: ['svc-beta'],
      timestamp: '2026-12-22T12:00:10.000Z',
      title: 'Identical Alert Title',
      description: 'Identical description wording.',
    }).signal!;

    const incA = createIncidentFromSignals({
      incidentId: 'inc-a',
      title: 'Identical Alert Title',
      signals: [sigA],
      createdBy: 't',
    });
    const incB = createIncidentFromSignals({
      incidentId: 'inc-b',
      title: 'Identical Alert Title',
      signals: [sigB],
      createdBy: 't',
    });

    const candidates = detectDuplicateIncidentCandidates(
      [incA, incB],
      buildDefaultDuplicateDetectionConfig({ enableDescriptionSimilarity: true }),
    );
    expect(candidates).toHaveLength(0);
  });
});