/**
 * ISSUE-541: Investigation report generation.
 */
import { AuditDataset, CorrelationResult } from './audit-correlation';
import { AuditQuery, AuditQueryResult, queryAuditDataset } from './audit-query-engine';
import { correlateDecisions } from './decision-correlation';
import { buildInvestigationGraph, getIsolatedNodeIds, getHighlyConnectedNodeIds, InvestigationGraph } from './investigation-graph';
import { findOutcomeInconsistencies, InconsistencyCandidate } from './outcome-consistency-check';

export interface InvestigationReport {
  generatedAt: string;
  query: AuditQuery;
  queryResult: AuditQueryResult;
  correlations: CorrelationResult[];
  graph: InvestigationGraph;
  inconsistencies: InconsistencyCandidate[];
  isolatedNodeIds: string[];
  highlyConnectedNodeIds: string[];
  missingInformation: string[];
  limitations: string[];
}

export function generateInvestigationReport(
  dataset: AuditDataset,
  query: AuditQuery,
  options?: { now?: string; highConnectivityDegree?: number },
): InvestigationReport {
  const queryResult = queryAuditDataset(dataset, query);
  const scopedDataset: AuditDataset = {
    decisions: queryResult.decisions,
    events: queryResult.events,
  };
  const correlations = correlateDecisions(scopedDataset);
  const graph = buildInvestigationGraph(scopedDataset, { includeIsolated: true });
  // make deterministic timestamp
  graph.metadata.generatedAt = options?.now ?? '1970-01-01T00:00:00.000Z';
  const inconsistencies = findOutcomeInconsistencies(scopedDataset);
  const missingInformation = findMissingInformation(scopedDataset);

  return {
    generatedAt: options?.now ?? '1970-01-01T00:00:00.000Z',
    query,
    queryResult,
    correlations,
    graph,
    inconsistencies,
    isolatedNodeIds: getIsolatedNodeIds(graph),
    highlyConnectedNodeIds: getHighlyConnectedNodeIds(graph, options?.highConnectivityDegree ?? 3),
    missingInformation,
    limitations: [
      'Application-level audit data only; no on-chain verification performed.',
      'Correlations indicate shared references, not proof of wrongdoing or compliance status.',
      'Inconsistency candidates require human investigation.',
      'Graph is an in-memory representation; not a graph database.',
    ],
  };
}

export function renderInvestigationReportText(report: InvestigationReport): string {
  const lines: string[] = [];
  lines.push('# Compliance Audit Investigation Report');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Query operator: ${report.queryResult.operator}`);
  lines.push(`Applied filters: ${report.queryResult.appliedFilters.join(', ') || '(none)'}`);
  lines.push(`Matched decisions: ${report.queryResult.matchedDecisionIds.join(', ') || '(none)'}`);
  lines.push('');
  lines.push('## Correlations');
  if (report.correlations.length === 0) lines.push('- none');
  for (const c of report.correlations) lines.push(`- [${c.relationship}] ${c.explanation}`);
  lines.push('');
  lines.push('## Inconsistency candidates');
  if (report.inconsistencies.length === 0) lines.push('- none');
  for (const i of report.inconsistencies) lines.push(`- [${i.type}] ${i.explanation} (${i.caveat})`);
  lines.push('');
  lines.push('## Missing information');
  if (report.missingInformation.length === 0) lines.push('- none');
  for (const m of report.missingInformation) lines.push(`- ${m}`);
  lines.push('');
  lines.push('## Limitations');
  for (const l of report.limitations) lines.push(`- ${l}`);
  return lines.join('\n');
}

export function exportInvestigationReportJson(report: InvestigationReport): string {
  return JSON.stringify(report, null, 2);
}

function findMissingInformation(dataset: AuditDataset): string[] {
  const missing: string[] = [];
  for (const d of dataset.decisions) {
    if (!d.transaction) missing.push(`Decision ${d.decisionId} is missing transaction reference.`);
    if (!d.policy) missing.push(`Decision ${d.decisionId} is missing policy reference.`);
    if (d.accounts.length === 0) missing.push(`Decision ${d.decisionId} has no account references.`);
    if (d.evidence.length === 0) missing.push(`Decision ${d.decisionId} has no evidence references.`);
    const hasEvents = dataset.events.some((e) => e.decisionId === d.decisionId);
    if (!hasEvents) missing.push(`Decision ${d.decisionId} has no audit events.`);
  }
  const knownDecisions = new Set(dataset.decisions.map((d) => d.decisionId));
  for (const e of dataset.events) {
    if (!knownDecisions.has(e.decisionId)) missing.push(`Event ${e.eventId} references unknown decision ${e.decisionId}.`);
  }
  return missing.sort();
}
