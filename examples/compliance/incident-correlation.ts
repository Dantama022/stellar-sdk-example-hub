/**
 * Runnable offline demo for ISSUE-555: creates incident records from
 * ISSUE-554 anomaly findings and synthetic alerts, detects proposed duplicate
 * candidates, links a related incident, performs an authorized consolidation
 * preserving original IDs and history, and outputs a correlation report.
 *
 * Run: npx ts-node examples/compliance/incident-correlation.ts
 */
import {
  buildDefaultDuplicateDetectionConfig,
  detectDuplicateIncidentCandidates,
} from './duplicate-incident-detector';
import { consolidateDuplicateIncidents } from './incident-consolidator';
import {
  buildIncidentCorrelationReport,
  formatIncidentCorrelationReportText,
} from './incident-correlation-report';
import { createIncidentFixtures } from './incident-fixtures/fixtures';
import { transitionIncidentStatus } from './incident-lifecycle';
import {
  addIncidentRelationship,
  syncRelatedIncidentIds,
} from './incident-relationship-manager';
import { IncidentRelationship } from './incident-types';

export function runIncidentCorrelationDemo(): string {
  const fx = createIncidentFixtures();
  // Move primary incident into investigating to showcase status preservation.
  let incidents = fx.incidents.map((inc) =>
    inc.incidentId === 'inc-2026-001'
      ? transitionIncidentStatus(
          inc,
          'investigating',
          'alice-ic',
          '2026-12-22T12:04:00.000Z',
          'Active investigation underway.',
        )
      : inc,
  );
  let relationships: IncidentRelationship[] = [];

  // 1. Detect proposed duplicate candidates before any consolidation.
  const preCandidates = detectDuplicateIncidentCandidates(
    incidents,
    buildDefaultDuplicateDetectionConfig(),
  );

  // 2. Link related incident sharing upstream dependency without merging it.
  relationships = addIncidentRelationship(relationships, incidents, {
    relationshipId: 'rel-001',
    sourceIncidentId: 'inc-2026-003',
    targetIncidentId: 'inc-2026-001',
    type: 'related_to',
    createdAtUtc: '2026-12-22T12:06:00.000Z',
    createdBy: 'alice-ic',
    authorizerRole: 'incident_commander',
    rationale: 'Both share compliance-horizon-adapter dependency during the same window.',
  });
  incidents = syncRelatedIncidentIds(incidents, relationships);

  // 3. Explicitly consolidate confirmed duplicate (inc-2026-002 -> inc-2026-001).
  const consolidated = consolidateDuplicateIncidents(
    incidents,
    relationships,
    'inc-2026-001',
    'inc-2026-002',
    {
      decisionId: 'cons-001',
      authorizedBy: 'alice-ic',
      authorizerRole: 'incident_commander',
      decidedAtUtc: '2026-12-22T12:10:00.000Z',
      reason: 'Confirmed identical Evidence API latency spike across telemetry and pager alert.',
      statusResolutionStrategy: 'keep_survivor',
    },
  );

  const report = buildIncidentCorrelationReport({
    reportId: 'icr-2026-12-22-001',
    generatedAt: fx.generatedAt,
    incidents: consolidated.incidents,
    proposedDuplicateCandidates: preCandidates,
    relationships: consolidated.relationships,
    consolidations: [consolidated.decision],
  });

  return formatIncidentCorrelationReportText(report);
}

if (require.main === module) {
  console.log(runIncidentCorrelationDemo());
}