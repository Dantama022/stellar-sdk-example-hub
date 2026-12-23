import { ComplianceDependencyGraph, ImpactAnalysisResult, TraceabilityReport } from './evidence-dependency-graph';
import { validateGraph } from './graph-validator';
import { getDependencyChainForVerificationResult, getEvidenceUsedByMultipleFindings, listRequirementsWithIncompleteEvidence } from './traceability-queries';

export function buildTraceabilityReport(
  graph: ComplianceDependencyGraph,
  options?: { reportId?: string; impactAnalysis?: ImpactAnalysisResult; timestamp?: string },
): TraceabilityReport {
  const validation = validateGraph(graph);
  const nodesByType: Record<string, number> = {};
  for (const node of graph.nodes.values()) {
    nodesByType[node.type] = (nodesByType[node.type] || 0) + 1;
  }
  const edgesByType: Record<string, number> = {};
  for (const edge of graph.edges) {
    edgesByType[edge.type] = (edgesByType[edge.type] || 0) + 1;
  }

  const incompleteDependencyChains: Array<{ nodeId: string; reason: string }> = [];
  for (const reqId of validation.requirementsWithoutEvidence) {
    incompleteDependencyChains.push({ nodeId: reqId, reason: 'Requirement has no supporting evidence.' });
  }
  for (const actionId of validation.correctiveActionsWithoutRequirements) {
    incompleteDependencyChains.push({ nodeId: actionId, reason: 'Corrective action has no verification requirements.' });
  }
  for (const findingId of validation.findingsWithoutRemediation) {
    incompleteDependencyChains.push({ nodeId: findingId, reason: 'Finding has no corrective action.' });
  }

  const verificationTraceabilityPaths = Array.from(graph.nodes.values())
    .filter((n) => n.type === 'verification_result')
    .map((n) => ({ verificationResultId: n.id, path: getDependencyChainForVerificationResult(graph, n.id) }));

  return {
    reportId: options?.reportId || `traceability:${Date.now()}`,
    timestamp: options?.timestamp || new Date().toISOString(),
    summary: {
      nodeCount: graph.nodes.size,
      edgeCount: graph.edges.length,
      nodesByType,
      edgesByType,
    },
    integrityIssues: validation.issues,
    orphanedEvidence: validation.orphanedEvidence,
    requirementsWithoutEvidence: validation.requirementsWithoutEvidence,
    correctiveActionsWithoutRequirements: validation.correctiveActionsWithoutRequirements,
    findingsWithoutRemediation: validation.findingsWithoutRemediation,
    incompleteDependencyChains,
    evidenceReuse: getEvidenceUsedByMultipleFindings(graph),
    impactAnalysis: options?.impactAnalysis,
    verificationTraceabilityPaths,
  };
}

export function formatTraceabilityReportJson(report: TraceabilityReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatTraceabilityReportTerminal(report: TraceabilityReport): string {
  const lines: string[] = [];
  lines.push('=== Compliance Evidence Dependency Traceability Report ===');
  lines.push(`Report: ${report.reportId}`);
  lines.push(`Timestamp: ${report.timestamp}`);
  lines.push(`Nodes: ${report.summary.nodeCount}  Edges: ${report.summary.edgeCount}`);
  lines.push(`Nodes by type: ${JSON.stringify(report.summary.nodesByType)}`);
  lines.push(`Edges by type: ${JSON.stringify(report.summary.edgesByType)}`);
  lines.push('');
  lines.push(`Integrity issues: ${report.integrityIssues.length}`);
  for (const issue of report.integrityIssues) {
    lines.push(`- [${issue.level}] ${issue.code}: ${issue.message}`);
  }
  lines.push('');
  lines.push(`Orphaned evidence: ${report.orphanedEvidence.join(', ') || '(none)'}`);
  lines.push(`Requirements without evidence: ${report.requirementsWithoutEvidence.join(', ') || '(none)'}`);
  lines.push(`Actions without requirements: ${report.correctiveActionsWithoutRequirements.join(', ') || '(none)'}`);
  lines.push(`Findings without remediation: ${report.findingsWithoutRemediation.join(', ') || '(none)'}`);
  if (report.evidenceReuse.length > 0) {
    lines.push('');
    lines.push('Evidence reuse:');
    for (const reuse of report.evidenceReuse) {
      lines.push(`- ${reuse.evidenceId} used by ${reuse.findingIds.length} findings: ${reuse.findingIds.join(', ')}`);
    }
  }
  if (report.impactAnalysis) {
    lines.push('');
    lines.push(`Impact analysis for ${report.impactAnalysis.changedNodeId}:`);
    for (const impacted of report.impactAnalysis.impacted) {
      lines.push(`- ${impacted.nodeId} (${impacted.nodeType}) ${impacted.previousStatus ?? 'n/a'} -> ${impacted.newStatus ?? 'n/a'} via ${impacted.path.join(' -> ')}`);
      lines.push(`  reason: ${impacted.reason}`);
    }
    lines.push(`Unaffected nodes: ${report.impactAnalysis.unaffectedNodeIds.length}`);
  }
  if (report.verificationTraceabilityPaths.length > 0) {
    lines.push('');
    lines.push('Verification traceability paths:');
    for (const path of report.verificationTraceabilityPaths) {
      lines.push(`- ${path.verificationResultId}: ${path.path.join(' -> ')}`);
    }
  }
  return lines.join('\n');
}
