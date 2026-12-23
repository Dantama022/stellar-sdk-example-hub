/**
 * Compliance Audit Investigation Report Generator & CLI Demo (ISSUE-541).
 *
 * Combines structured query results, cross-decision correlations, investigation
 * graphs, outcome consistency candidates, incomplete-record diagnostics, and
 * explicit investigation limitations into deterministic JSON and readable
 * terminal reports.
 *
 * Run:
 *   npx ts-node examples/compliance/investigation-report.ts
 *   npx ts-node examples/compliance/investigation-report.ts --json
 */

import {
  AuditCorrelationRelationshipType,
  AuditRecordValidationWarning,
  ComplianceAuditEvent,
  CorrelationConfidenceLevel,
  DecisionAuditSummary,
  DecisionCorrelationResult,
  NON_ATTRIBUTION_NOTE,
} from './audit-correlation';
import {
  AuditQueryInput,
  AuditQueryResult,
  queryAuditEvents,
  queryByAccount,
  queryByEvidence,
  queryByTransactionHash,
} from './audit-query-engine';
import { correlateDecisions, CorrelationOptions } from './decision-correlation';
import {
  buildInvestigationGraph,
  exportInvestigationGraphJson,
  InvestigationGraph,
  InvestigationGraphOptions,
} from './investigation-graph';
import {
  checkOutcomeConsistency,
  InconsistencyCandidate,
  OutcomeConsistencyOptions,
} from './outcome-consistency-check';
import { buildSyntheticAuditDataset } from './fixtures/synthetic-audit-dataset';

export const INVESTIGATION_LIMITATIONS: readonly string[] = [
  'Application-level audit data only: compliance decisions are stored off-ledger and are NOT recorded on or verified by the Stellar network.',
  'Stellar transaction hashes, account public keys, and asset identifiers are treated strictly as references, not proof of compliance status, account ownership, or legal identity.',
  'Correlated attributes and divergent outcome candidates indicate areas for human review only and never prove wrongdoing or a compliance violation.',
  'Confidence levels reflect identifier match exactness (exact identifier vs composite vs metadata) under documented rules, not statistical probabilities or risk scores.',
  'Incomplete, missing, or malformed audit records may hide additional relationships or explain apparent outcome discrepancies.',
];

export interface RelevantEventReference {
  eventId: string;
  decisionId: string;
  eventType: string;
  decisionState: string;
  timestamp: string;
  actorId: string;
}

export interface RelationshipExplanationEntry {
  correlationId: string;
  decisionIds: [string, string];
  relationshipType: AuditCorrelationRelationshipType;
  confidence: CorrelationConfidenceLevel;
  explanation: string;
  sourceEventIds: string[];
}

export interface InvestigationReportOptions {
  /** Explicit ISO timestamp to keep generated reports deterministic. */
  generatedAt: string;
  /** Structured audit query applied to scope the investigation. Defaults to all events. */
  query?: AuditQueryInput;
  /** Correlation filtering options (relationship types, date range, min confidence). */
  correlationOptions?: Omit<CorrelationOptions, 'decisionIds'>;
  /** Graph construction options (depth limit, relationship filters, seed nodes). */
  graphOptions?: InvestigationGraphOptions;
  /** Outcome consistency check options. */
  consistencyOptions?: OutcomeConsistencyOptions;
  /** Include full serialized graph structure in the report. Default: true. */
  includeGraph?: boolean;
}

export interface ComplianceInvestigationReport {
  reportVersion: '1.0.0';
  generatedAt: string;
  queryParameters: {
    query: AuditQueryInput;
    semanticsDescription: string;
    correlationFilters: {
      relationshipTypes: AuditCorrelationRelationshipType[] | 'all';
      dateRange: { from?: string; to?: string } | null;
      minConfidence: CorrelationConfidenceLevel;
    };
  };
  matchingDecisions: DecisionAuditSummary[];
  correlatedRecords: DecisionCorrelationResult[];
  relationshipExplanations: RelationshipExplanationEntry[];
  relevantEventReferences: RelevantEventReference[];
  potentialInconsistencies: InconsistencyCandidate[];
  graphSummary: InvestigationGraph['metrics'];
  graph?: InvestigationGraph;
  missingOrIncompleteAuditInfo: {
    warnings: AuditRecordValidationWarning[];
    incompleteDecisions: Array<{ decisionId: string; missingFields: string[] }>;
  };
  investigationLimitations: readonly string[];
  nonAttributionNote: string;
}

function deduplicateWarnings(
  warnings: readonly AuditRecordValidationWarning[],
): AuditRecordValidationWarning[] {
  const seen = new Set<string>();
  const unique: AuditRecordValidationWarning[] = [];
  for (const w of warnings) {
    const key = `${w.code}|${w.severity}|${w.eventId ?? ''}|${w.decisionId ?? ''}|${w.field ?? ''}|${w.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(w);
    }
  }
  return unique.sort(
    (a, b) =>
      a.code.localeCompare(b.code) ||
      (a.decisionId ?? '').localeCompare(b.decisionId ?? '') ||
      (a.eventId ?? '').localeCompare(b.eventId ?? '') ||
      a.message.localeCompare(b.message),
  );
}

/**
 * Generates a deterministic compliance investigation report from local or
 * synthetic audit events.
 */
export function buildInvestigationReport(
  events: readonly ComplianceAuditEvent[],
  options: InvestigationReportOptions,
): ComplianceInvestigationReport {
  const query: AuditQueryInput = options.query ?? {};
  const queryResult: AuditQueryResult = queryAuditEvents(events, query);

  const correlationReport = correlateDecisions(events, {
    ...options.correlationOptions,
    ...(queryResult.matchingDecisionIds.length > 0 && Object.keys(query).length > 0
      ? { decisionIds: queryResult.matchingDecisionIds }
      : {}),
  });

  // Collect all decisions involved in either query matches or correlations for consistency & graph analysis.
  const involvedDecisionSet = new Set<string>(queryResult.matchingDecisionIds);
  for (const corr of correlationReport.correlations) {
    involvedDecisionSet.add(corr.decisionIds[0]);
    involvedDecisionSet.add(corr.decisionIds[1]);
  }

  const scopedEvents =
    Object.keys(query).length > 0
      ? events.filter((e) => involvedDecisionSet.has(e.decisionId))
      : [...events];

  const consistencyReport = checkOutcomeConsistency(scopedEvents, options.consistencyOptions);

  const graph = buildInvestigationGraph(scopedEvents, {
    ...(options.correlationOptions?.relationshipTypes
      ? { relationshipTypes: options.correlationOptions.relationshipTypes }
      : {}),
    ...(options.correlationOptions?.dateRange
      ? { dateRange: options.correlationOptions.dateRange }
      : {}),
    ...options.graphOptions,
  });

  const relevantEventIds = new Set<string>();
  for (const ev of queryResult.matchingEvents) relevantEventIds.add(ev.eventId);
  for (const corr of correlationReport.correlations) {
    for (const id of corr.sourceEventIds) relevantEventIds.add(id);
  }
  for (const cand of consistencyReport.candidates) {
    for (const id of cand.sourceEventIds) relevantEventIds.add(id);
  }

  const relevantEventReferences: RelevantEventReference[] = events
    .filter((e) => relevantEventIds.has(e.eventId))
    .map((e) => ({
      eventId: e.eventId,
      decisionId: e.decisionId,
      eventType: e.eventType,
      decisionState: e.decisionState,
      timestamp: e.timestamp,
      actorId: e.actorId,
    }))
    .sort(
      (a, b) =>
        a.timestamp.localeCompare(b.timestamp) ||
        a.decisionId.localeCompare(b.decisionId) ||
        a.eventId.localeCompare(b.eventId),
    );

  const relationshipExplanations: RelationshipExplanationEntry[] =
    correlationReport.correlations.map((c) => ({
      correlationId: c.correlationId,
      decisionIds: c.decisionIds,
      relationshipType: c.relationshipType,
      confidence: c.confidence,
      explanation: c.explanation,
      sourceEventIds: c.sourceEventIds,
    }));

  const incompleteDecisions = queryResult.decisionSummaries
    .filter((s) => !s.isComplete)
    .map((s) => ({
      decisionId: s.decision.decisionId,
      missingFields: s.missingFields,
    }))
    .sort((a, b) => a.decisionId.localeCompare(b.decisionId));

  const warnings = deduplicateWarnings([
    ...queryResult.warnings,
    ...correlationReport.warnings,
    ...consistencyReport.warnings,
    ...graph.warnings,
  ]);

  const report: ComplianceInvestigationReport = {
    reportVersion: '1.0.0',
    generatedAt: options.generatedAt,
    queryParameters: {
      query,
      semanticsDescription: queryResult.semanticsDescription,
      correlationFilters: {
        relationshipTypes: options.correlationOptions?.relationshipTypes ?? 'all',
        dateRange: options.correlationOptions?.dateRange ?? null,
        minConfidence: options.correlationOptions?.minConfidence ?? 'low',
      },
    },
    matchingDecisions: queryResult.decisionSummaries,
    correlatedRecords: correlationReport.correlations,
    relationshipExplanations,
    relevantEventReferences,
    potentialInconsistencies: consistencyReport.candidates,
    graphSummary: graph.metrics,
    ...(options.includeGraph !== false ? { graph } : {}),
    missingOrIncompleteAuditInfo: {
      warnings,
      incompleteDecisions,
    },
    investigationLimitations: INVESTIGATION_LIMITATIONS,
    nonAttributionNote: NON_ATTRIBUTION_NOTE,
  };

  return report;
}

/**
 * Exports a ComplianceInvestigationReport as deterministic pretty-printed JSON.
 */
export function exportInvestigationReportJson(report: ComplianceInvestigationReport): string {
  return JSON.stringify(report, null, 2);
}

/**
 * Formats a ComplianceInvestigationReport for readable terminal inspection.
 */
export function formatInvestigationReportTerminal(report: ComplianceInvestigationReport): string {
  const lines: string[] = [];
  const list = (items: string[]): string[] =>
    items.length > 0 ? items.map((item) => `  - ${item}`) : ['  (none)'];

  lines.push('========================================================================');
  lines.push('Stellar Transaction Compliance Audit Investigation Report');
  lines.push(`Generated At: ${report.generatedAt}`);
  lines.push('========================================================================');

  lines.push('');
  lines.push('== Query Parameters ==');
  lines.push(`Semantics: ${report.queryParameters.semanticsDescription}`);
  lines.push(`Query JSON: ${JSON.stringify(report.queryParameters.query)}`);
  lines.push(
    `Correlation Filters: types=${
      Array.isArray(report.queryParameters.correlationFilters.relationshipTypes)
        ? report.queryParameters.correlationFilters.relationshipTypes.join(', ')
        : 'all'
    }, minConfidence=${report.queryParameters.correlationFilters.minConfidence}`,
  );

  lines.push('');
  lines.push(`== Matching Decisions (${report.matchingDecisions.length}) ==`);
  lines.push(
    ...list(
      report.matchingDecisions.map(
        (d) =>
          `${d.decision.decisionId} [state=${d.decision.state ?? 'unknown'}, outcome=${d.decision.outcome}, events=${d.eventCount}, complete=${d.isComplete}]`,
      ),
    ),
  );

  lines.push('');
  lines.push(`== Correlated Records & Explanations (${report.correlatedRecords.length}) ==`);
  lines.push(
    ...list(
      report.relationshipExplanations.map(
        (r) =>
          `[${r.relationshipType} | ${r.confidence}] ${r.decisionIds[0]} <-> ${r.decisionIds[1]}: ${r.explanation} (events: ${r.sourceEventIds.join(', ')})`,
      ),
    ),
  );

  lines.push('');
  lines.push(`== Investigation Graph Summary ==`);
  lines.push(
    `Nodes: ${report.graphSummary.nodeCount} | Edges: ${report.graphSummary.edgeCount} | Isolated decisions: ${report.graphSummary.isolatedDecisionIds.join(', ') || 'none'}`,
  );
  lines.push(
    `Highly connected nodes: ${
      report.graphSummary.highlyConnectedNodes
        .map((n) => `${n.nodeId} (degree=${n.degree})`)
        .join(', ') || 'none'
    }`,
  );

  lines.push('');
  lines.push(`== Potential Outcome Inconsistencies (${report.potentialInconsistencies.length}) ==`);
  lines.push(
    ...list(
      report.potentialInconsistencies.map(
        (c) => `[${c.category}] (${c.decisionIds.join(', ')}): ${c.rationale}`,
      ),
    ),
  );

  lines.push('');
  lines.push(`== Relevant Event References (${report.relevantEventReferences.length}) ==`);
  lines.push(
    ...list(
      report.relevantEventReferences.map(
        (e) =>
          `${e.eventId} (${e.decisionId}) ${e.timestamp} ${e.eventType} -> ${e.decisionState} by ${e.actorId}`,
      ),
    ),
  );

  lines.push('');
  lines.push(
    `== Missing or Incomplete Audit Information (${report.missingOrIncompleteAuditInfo.warnings.length} warnings) ==`,
  );
  lines.push(
    ...list(
      report.missingOrIncompleteAuditInfo.warnings.map(
        (w) => `[${w.severity.toUpperCase()} ${w.code}] ${w.message}`,
      ),
    ),
  );

  lines.push('');
  lines.push('== Investigation Limitations ==');
  lines.push(...list([...report.investigationLimitations]));

  return lines.join('\n');
}

export interface AuditCorrelationDemoOutput {
  generatedAt: string;
  byTransactionHash: AuditQueryResult;
  bySharedAccount: AuditQueryResult;
  byCommonEvidence: AuditQueryResult;
  relationshipGraphJson: string;
  inconsistencyReport: ComplianceInvestigationReport;
  filteredByDateAndType: ComplianceInvestigationReport;
  incompleteRecordsReport: ComplianceInvestigationReport;
}

/**
 * Demonstrates all 7 investigation scenarios from ISSUE-541 using local
 * synthetic fixtures without any live Stellar network access.
 */
export function runAuditCorrelationDemo(): AuditCorrelationDemoOutput {
  const generatedAt = '2026-12-22T00:00:00.000Z';
  const dataset = buildSyntheticAuditDataset();

  const byTransactionHash = queryByTransactionHash(dataset.events, dataset.references.txHashShared);
  const bySharedAccount = queryByAccount(dataset.events, dataset.references.accountAlice);
  const byCommonEvidence = queryByEvidence(dataset.events, dataset.references.sharedEvidenceId);

  const subgraph = buildInvestigationGraph(dataset.events, {
    seedNodeIds: ['dec-001'],
    maxDepth: 2,
    excludeUnrelated: true,
    highConnectivityThreshold: 3,
  });

  const inconsistencyReport = buildInvestigationReport(dataset.events, {
    generatedAt,
    includeGraph: false,
  });

  const filteredByDateAndType = buildInvestigationReport(dataset.events, {
    generatedAt,
    query: {
      timeRange: {
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-10T23:59:59.000Z',
      },
    },
    correlationOptions: {
      relationshipTypes: ['shared_transaction', 'shared_evidence', 'shared_account'],
      dateRange: {
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-10T23:59:59.000Z',
      },
      minConfidence: 'medium',
    },
    includeGraph: false,
  });

  const incompleteRecordsReport = buildInvestigationReport(
    [...dataset.incompleteAndMalformedEvents],
    {
      generatedAt,
      includeGraph: false,
    },
  );

  return {
    generatedAt,
    byTransactionHash,
    bySharedAccount,
    byCommonEvidence,
    relationshipGraphJson: exportInvestigationGraphJson(subgraph),
    inconsistencyReport,
    filteredByDateAndType,
    incompleteRecordsReport,
  };
}

if (require.main === module) {
  const demo = runAuditCorrelationDemo();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(demo, null, 2));
  } else {
    console.log(formatInvestigationReportTerminal(demo.inconsistencyReport));
    console.log('\n--- Filtered by Date & Relationship Type ---\n');
    console.log(formatInvestigationReportTerminal(demo.filteredByDateAndType));
    console.log('\n--- Incomplete & Malformed Audit Records ---\n');
    console.log(formatInvestigationReportTerminal(demo.incompleteRecordsReport));
  }
}
