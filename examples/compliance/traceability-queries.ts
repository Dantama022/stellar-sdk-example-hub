import { ComplianceDependencyGraph } from './evidence-dependency-graph';
import { getIncoming, getOutgoing } from './graph-builder';

export function getEvidenceForFinding(graph: ComplianceDependencyGraph, findingId: string): string[] {
  const actions = getIncoming(graph, findingId, 'addresses').map((e) => e.from);
  const requirements = actions.flatMap((a) => getOutgoing(graph, a, 'requires').map((e) => e.to));
  const evidence = requirements.flatMap((r) => getOutgoing(graph, r, 'supported_by').map((e) => e.to));
  return Array.from(new Set(evidence));
}

export function getFindingsAffectedByEvidence(graph: ComplianceDependencyGraph, evidenceId: string): string[] {
  const requirements = getIncoming(graph, evidenceId, 'supported_by').map((e) => e.from);
  const actions = requirements.flatMap((r) => getIncoming(graph, r, 'requires').map((e) => e.from));
  const findings = actions.flatMap((a) => getOutgoing(graph, a, 'addresses').map((e) => e.to));
  return Array.from(new Set(findings));
}

export function traceFailedRequirementToEvidence(
  graph: ComplianceDependencyGraph,
  requirementId: string,
): Array<{ requirementId: string; evidenceId: string; evidenceStatus?: string; path: string[] }> {
  const req = graph.nodes.get(requirementId);
  if (!req) return [];
  const evidenceEdges = getOutgoing(graph, requirementId, 'supported_by');
  return evidenceEdges.map((e) => {
    const evidenceNode = graph.nodes.get(e.to);
    return {
      requirementId,
      evidenceId: e.to,
      evidenceStatus: (evidenceNode as { verificationStatus?: string } | undefined)?.verificationStatus,
      path: [requirementId, e.to],
    };
  });
}

export function listRequirementsWithIncompleteEvidence(graph: ComplianceDependencyGraph): string[] {
  const result: string[] = [];
  for (const node of graph.nodes.values()) {
    if (node.type !== 'requirement') continue;
    const evidenceEdges = getOutgoing(graph, node.id, 'supported_by');
    if (evidenceEdges.length === 0) {
      result.push(node.id);
      continue;
    }
    const hasIncomplete = evidenceEdges.some((e) => {
      const ev = graph.nodes.get(e.to);
      const status = (ev as { verificationStatus?: string } | undefined)?.verificationStatus;
      return status !== 'verified';
    });
    const reqStatus = (node as { status?: string }).status;
    if (hasIncomplete || reqStatus === 'failed' || reqStatus === 'unsatisfied' || reqStatus === 'inconclusive') {
      result.push(node.id);
    }
  }
  return Array.from(new Set(result));
}

export function getDependencyChainForVerificationResult(
  graph: ComplianceDependencyGraph,
  verificationResultId: string,
): string[] {
  // Walk upward from verification result to requirements/actions/findings and downward to evidence.
  const chain: string[] = [verificationResultId];
  const visited = new Set<string>([verificationResultId]);
  const queue = [verificationResultId];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const neighbors = [
      ...getIncoming(graph, cur).map((e) => e.from),
      ...getOutgoing(graph, cur).map((e) => e.to),
    ];
    for (const n of neighbors) {
      if (visited.has(n)) continue;
      visited.add(n);
      chain.push(n);
      queue.push(n);
    }
  }
  return chain;
}

export function getEvidenceUsedByMultipleFindings(graph: ComplianceDependencyGraph): Array<{ evidenceId: string; findingIds: string[] }> {
  const result: Array<{ evidenceId: string; findingIds: string[] }> = [];
  for (const node of graph.nodes.values()) {
    if (node.type !== 'evidence') continue;
    const findings = getFindingsAffectedByEvidence(graph, node.id);
    if (findings.length > 1) {
      result.push({ evidenceId: node.id, findingIds: findings });
    }
  }
  return result;
}
