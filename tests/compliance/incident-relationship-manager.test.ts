import { createIncidentFixtures } from '../../examples/compliance/incident-fixtures/fixtures';
import {
  IncidentRelationshipError,
  addIncidentRelationship,
} from '../../examples/compliance/incident-relationship-manager';
import { IncidentRelationship } from '../../examples/compliance/incident-types';

describe('ISSUE-555 Incident Relationship Manager', () => {
  test('enforces authorization on caused_by, detects cycles, and rejects contradictions', () => {
    const fx = createIncidentFixtures();
    let rels: IncidentRelationship[] = [];

    // Unauthorized role cannot create caused_by.
    expect(() =>
      addIncidentRelationship(rels, fx.incidents, {
        relationshipId: 'r-unauth',
        sourceIncidentId: 'inc-2026-001',
        targetIncidentId: 'inc-2026-003',
        type: 'caused_by',
        createdAtUtc: '2026-12-22T12:05:00.000Z',
        createdBy: 'intern',
        authorizerRole: 'viewer',
        rationale: 'Speculative link',
      }),
    ).toThrow(IncidentRelationshipError);

    rels = addIncidentRelationship(rels, fx.incidents, {
      relationshipId: 'r-1',
      sourceIncidentId: 'inc-2026-001',
      targetIncidentId: 'inc-2026-003',
      type: 'caused_by',
      createdAtUtc: '2026-12-22T12:05:00.000Z',
      createdBy: 'alice',
      authorizerRole: 'incident_commander',
      rationale: 'Confirmed via trace analysis.',
    });

    // Reverse caused_by creates cycle.
    expect(() =>
      addIncidentRelationship(rels, fx.incidents, {
        relationshipId: 'r-cyc',
        sourceIncidentId: 'inc-2026-003',
        targetIncidentId: 'inc-2026-001',
        type: 'caused_by',
        createdAtUtc: '2026-12-22T12:06:00.000Z',
        createdBy: 'alice',
        authorizerRole: 'incident_commander',
        rationale: 'Circular link',
      }),
    ).toThrow(IncidentRelationshipError);

    // Contradictory supersedes on same pair.
    expect(() =>
      addIncidentRelationship(rels, fx.incidents, {
        relationshipId: 'r-contra',
        sourceIncidentId: 'inc-2026-001',
        targetIncidentId: 'inc-2026-003',
        type: 'supersedes',
        createdAtUtc: '2026-12-22T12:07:00.000Z',
        createdBy: 'alice',
        authorizerRole: 'incident_commander',
        rationale: 'Contradiction test',
      }),
    ).toThrow(IncidentRelationshipError);
  });
});