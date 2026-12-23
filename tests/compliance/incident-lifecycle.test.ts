import { consolidateDuplicateIncidents } from '../../examples/compliance/incident-consolidator';
import { createIncidentFixtures } from '../../examples/compliance/incident-fixtures/fixtures';
import {
  InvalidLifecycleTransitionError,
  detectIncidentStatusConflicts,
  transitionIncidentStatus,
} from '../../examples/compliance/incident-lifecycle';

describe('ISSUE-555 Incident Lifecycle Synchronization', () => {
  test('validates lifecycle transitions and flags divergent consolidated statuses', () => {
    const fx = createIncidentFixtures();
    let inc1 = fx.incidents.find((i) => i.incidentId === 'inc-2026-001')!;

    // open -> closed directly is invalid
    expect(() =>
      transitionIncidentStatus(inc1, 'closed', 'alice', '2026-12-22T12:05:00.000Z', 'Skip triage'),
    ).toThrow(InvalidLifecycleTransitionError);

    inc1 = transitionIncidentStatus(
      inc1,
      'acknowledged',
      'alice',
      '2026-12-22T12:05:00.000Z',
      'Acknowledged incident',
    );
    inc1 = transitionIncidentStatus(
      inc1,
      'resolved',
      'alice',
      '2026-12-22T12:08:00.000Z',
      'Upstream dependency recovered',
    );
    expect(inc1.history).toHaveLength(3);

    const updatedList = fx.incidents.map((i) => (i.incidentId === inc1.incidentId ? inc1 : i));
    const cons = consolidateDuplicateIncidents(
      updatedList,
      [],
      'inc-2026-001',
      'inc-2026-002',
      {
        decisionId: 'c-div',
        authorizedBy: 'alice',
        authorizerRole: 'incident_commander',
        decidedAtUtc: '2026-12-22T12:12:00.000Z',
        reason: 'Merge resolved survivor with still-open duplicate.',
        statusResolutionStrategy: 'keep_survivor',
      },
    );

    const conflicts = detectIncidentStatusConflicts(cons.incidents, cons.relationships);
    expect(conflicts.some((c) => c.kind === 'consolidated_status_divergence')).toBe(true);
  });
});