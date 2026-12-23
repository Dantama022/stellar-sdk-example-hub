/**
 * Generates deterministic JSON and readable terminal correlation reports
 * clearly distinguishing proposed duplicate candidates from confirmed
 * consolidations, listing unresolved conflicts and review actions (ISSUE-555).
 */
import { detectIncidentStatusConflicts } from './incident-lifecycle';
import {
  ConsolidationDecision,
  DuplicateIncidentCandidate,
  INCIDENT_CORRELATION_DISCLAIMER,
  IncidentCorrelationReport,
  IncidentRecord,
  IncidentRelationship,
} from './incident-types';

export interface BuildIncidentCorrelationReportInput {
  reportId: string;
  generatedAt: string;
  incidents: readonly IncidentRecord[];
  proposedDuplicateCandidates: readonly DuplicateIncidentCandidate[];
  relationships: readonly IncidentRelationship[];
  consolidations: readonly ConsolidationDecision[];
}

export function buildIncidentCorrelationReport(
  input: BuildIncidentCorrelationReportInput,
): IncidentCorrelationReport {
  const unresolvedConflicts = detectIncidentStatusConflicts(
    input.incidents,
    input.relationships,
  );

  const consolidatedTargetIds = new Set(
    input.incidents
      .filter((i) => i.consolidatedIntoIncidentId !== null)
      .map((i) => i.incidentId),
  );
  const candidateMemberIds = new Set(
    input.proposedDuplicateCandidates
      .filter((c) => c.status === 'proposed')
      .flatMap((c) => c.incidentIds),
  );
  const relMemberIds = new Set(
    input.relationships.flatMap((r) => [r.sourceIncidentId, r.targetIncidentId]),
  );

  const independentIncidentIds = input.incidents
    .filter(
      (i) =>
        !consolidatedTargetIds.has(i.incidentId) &&
        !candidateMemberIds.has(i.incidentId) &&
        !relMemberIds.has(i.incidentId),
    )
    .map((i) => i.incidentId)
    .sort();

  const actions = new Set<string>();
  for (const cand of input.proposedDuplicateCandidates) {
    if (cand.status === 'proposed') {
      actions.add(
        `Review proposed duplicate candidate ${cand.candidateId} (${cand.incidentIds.join(', ')}, score=${cand.score}) before deciding whether to link or consolidate.`,
      );
    }
  }
  for (const conflict of unresolvedConflicts) {
    actions.add(conflict.recommendedAction);
  }
  for (const inc of input.incidents) {
    if (inc.consolidatedIntoIncidentId === null && !inc.owner) {
      actions.add(`Assign an owner to active incident "${inc.incidentId}".`);
    }
  }

  return {
    reportId: input.reportId,
    generatedAt: input.generatedAt,
    incidentInventory: [...input.incidents]
      .sort((a, b) => a.incidentId.localeCompare(b.incidentId))
      .map((i) => ({
        incidentId: i.incidentId,
        title: i.title,
        severity: i.severity,
        category: i.category,
        status: i.status,
        affectedServices: [...i.affectedServices],
        owner: i.owner,
        signalCount: i.signalRefs.length,
        consolidatedIntoIncidentId: i.consolidatedIntoIncidentId,
        consolidatedFromIncidentIds: [...i.consolidatedFromIncidentIds],
        relatedIncidentIds: [...i.relatedIncidentIds],
      })),
    proposedDuplicateCandidates: [...input.proposedDuplicateCandidates],
    confirmedRelationships: [...input.relationships],
    consolidationHistory: [...input.consolidations],
    independentIncidentIds,
    unresolvedConflicts,
    recommendedReviewActions: [...actions],
    limitations: [
      'Duplicate detection uses deterministic local rules without external ITSM or ML tooling.',
      'Shared symptoms or overlapping timestamps do not establish a common root cause.',
      'Consolidations preserve original incident IDs and histories immutably in memory.',
    ],
    disclaimer: INCIDENT_CORRELATION_DISCLAIMER,
  };
}

export function formatIncidentCorrelationReportJson(
  report: IncidentCorrelationReport,
): string {
  return JSON.stringify(report, null, 2);
}

export function formatIncidentCorrelationReportText(
  report: IncidentCorrelationReport,
): string {
  const lines: string[] = [
    `Incident Correlation Report: ${report.reportId}`,
    `Generated At: ${report.generatedAt}`,
    `Inventory: ${report.incidentInventory.length} total | Independent: ${report.independentIncidentIds.length} | Proposed Duplicate Candidates: ${report.proposedDuplicateCandidates.length} | Confirmed Relationships: ${report.confirmedRelationships.length} | Consolidations: ${report.consolidationHistory.length}`,
    'Incidents:',
  ];

  for (const inv of report.incidentInventory) {
    const mergedTag = inv.consolidatedIntoIncidentId
      ? ` [consolidated -> ${inv.consolidatedIntoIncidentId}]`
      : inv.consolidatedFromIncidentIds.length > 0
        ? ` [survivor of: ${inv.consolidatedFromIncidentIds.join(', ')}]`
        : '';
    lines.push(
      `  - ${inv.incidentId} [${inv.severity}/${inv.status}] owner=${inv.owner ?? 'unassigned'} services=[${inv.affectedServices.join(', ')}]${mergedTag}`,
    );
  }

  if (report.proposedDuplicateCandidates.length > 0) {
    lines.push('Proposed Duplicate Candidates (unconfirmed — NOT auto-merged):');
    for (const c of report.proposedDuplicateCandidates) {
      lines.push(`  - ${c.candidateId} (score=${c.score}): ${c.explanation}`);
    }
  }

  if (report.consolidationHistory.length > 0) {
    lines.push('Confirmed Consolidations:');
    for (const d of report.consolidationHistory) {
      lines.push(
        `  - ${d.decisionId}: ${d.consolidatedIncidentId} -> ${d.survivorIncidentId} by ${d.authorizedBy} (${d.authorizerRole}), severity=${d.reconciledSeverity}, conflicts=${d.conflicts.length}`,
      );
    }
  }

  if (report.unresolvedConflicts.length > 0) {
    lines.push('Unresolved Conflicts:');
    for (const c of report.unresolvedConflicts) {
      lines.push(`  - [${c.kind}] ${c.detail}`);
    }
  }

  if (report.recommendedReviewActions.length > 0) {
    lines.push('Recommended Review Actions:');
    for (const action of report.recommendedReviewActions) {
      lines.push(`  - ${action}`);
    }
  }

  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}