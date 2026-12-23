import { ComplianceDependencyGraph, ImpactAnalysisResult, ImpactedNode } from './evidence-dependency-graph';
import { getIncoming } from './graph-builder';

function nodeStatus(graph: ComplianceDependencyGraph, nodeId: string): string | undefined {
  const node = graph.nodes.get(nodeId);
  if (!node) return undefined;
  return (node as { status?: string }).status;
}

function deriveRequirementStatus(graph: ComplianceDependencyGraph, requirementId: string): string {
  const evidenceEdges = (graph.adjacency.get(requirementId) || []).filter((e) => e.type === 'supported_by');
  if (evidenceEdges.length === 0) return 'unsatisfied';
  const statuses = evidenceEdges.map((e) => nodeStatus(graph, e.to));
  if (statuses.some((s) => s === 'invalid' || s === 'stale')) return 'failed';
  if (statuses.some((s) => s === 'pending' || s === 'unverified' || s === undefined)) return 'inconclusive';
  if (statuses.every((s) => s === 'verified')) return 'satisfied';
  return 'inconclusive';
}

function deriveActionStatus(graph: ComplianceDependencyGraph, actionId: string): string {
  const reqEdges = (graph.adjacency.get(actionId) || []).filter((e) => e.type === 'requires');
  if (reqEdges.length === 0) return 'planned';
  const statuses = reqEdges.map((e) => deriveRequirementStatus(graph, e.to));
  if (statuses.some((s) => s === 'failed')) return 'in_progress';
  if (statuses.every((s) => s === 'satisfied')) return 'completed';
  return 'in_progress';
}

function deriveFindingStatus(graph: ComplianceDependencyGraph, findingId: string): string {
  const actionEdges = (graph.reverseAdjacency.get(findingId) || []).filter((e) => e.type === 'addresses');
  if (actionEdges.length === 0) return 'open';
  const statuses = actionEdges.map((e) => deriveActionStatus(graph, e.from));
  if (statuses.every((s) => s === 'completed')) return 'verified';
  if (statuses.some((s) => s === 'in_progress' || s === 'completed')) return 'remediated';
  return 'open';
}

export function analyzeImpact(graph: ComplianceDependencyGraph, changedNodeId: string): ImpactAnalysisResult {
  const changed = graph.nodes.get(changedNodeId);
  if (!changed) {
    return { changedNodeId, impacted: [], unaffectedNodeIds: Array.from(graph.nodes.keys()) };
  }

  const impacted = new Map<string, ImpactedNode>();
  const queue: Array<{ nodeId: string; path: string[] }> = [{ nodeId: changedNodeId, path: [changedNodeId] }];
  const seen = new Set<string>([changedNodeId]);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const incoming = getIncoming(graph, current.nodeId);

    for (const edge of incoming) {
      const sourceNode = graph.nodes.get(edge.from);
      if (!sourceNode) continue;
      const nextPath = [...current.path, edge.from];

      // Traverse upward through dependency chain.
      let shouldInclude = false;
      let newStatus: string | undefined;
      let reason = '';

      if (edge.type === 'supported_by' && sourceNode.type === 'requirement') {
        shouldInclude = true;
        newStatus = deriveRequirementStatus(graph, sourceNode.id);
        reason = `Requirement ${sourceNode.id} depends on evidence ${current.nodeId} via ${edge.type}.`;
      } else if (edge.type === 'verified_by' && (sourceNode.type === 'requirement' || sourceNode.type === 'corrective_action')) {
        shouldInclude = true;
        newStatus = sourceNode.type === 'requirement' ? deriveRequirementStatus(graph, sourceNode.id) : deriveActionStatus(graph, sourceNode.id);
        reason = `${sourceNode.type} ${sourceNode.id} is affected by verification result ${current.nodeId}.`;
      } else if (edge.type === 'requires' && sourceNode.type === 'corrective_action') {
        shouldInclude = true;
        newStatus = deriveActionStatus(graph, sourceNode.id);
        reason = `Corrective action ${sourceNode.id} depends on requirement ${current.nodeId}.`;
      } else if (edge.type === 'addresses' && sourceNode.type === 'corrective_action') {
        // when walking from finding downward? not in this direction
        shouldInclude = false;
      }

      if (shouldInclude) {
        const previousStatus = nodeStatus(graph, sourceNode.id);
        const existing = impacted.get(sourceNode.id);
        if (!existing || nextPath.length < existing.path.length) {
          impacted.set(sourceNode.id, {
            nodeId: sourceNode.id,
            nodeType: sourceNode.type,
            previousStatus,
            newStatus,
            reason,
            path: nextPath,
          });
        }
        if (!seen.has(sourceNode.id)) {
          seen.add(sourceNode.id);
          queue.push({ nodeId: sourceNode.id, path: nextPath });
        }
      }
    }

    // Also propagate from requirements to actions to findings.
    const node = graph.nodes.get(current.nodeId);
    if (node?.type === 'requirement') {
      const reqIncoming = getIncoming(graph, node.id, 'requires');
      for (const edge of reqIncoming) {
        const action = graph.nodes.get(edge.from);
        if (!action) continue;
        const nextPath = [...current.path, action.id];
        const previousStatus = nodeStatus(graph, action.id);
        const newStatus = deriveActionStatus(graph, action.id);
        const reason = `Corrective action ${action.id} is affected because requirement ${node.id} changed.`;
        const existing = impacted.get(action.id);
        if (!existing || nextPath.length < existing.path.length) {
          impacted.set(action.id, { nodeId: action.id, nodeType: action.type, previousStatus, newStatus, reason, path: nextPath });
        }
        if (!seen.has(action.id)) { seen.add(action.id); queue.push({ nodeId: action.id, path: nextPath }); }
      }
    }
    if (node?.type === 'corrective_action') {
      const findingEdges = (graph.adjacency.get(node.id) || []).filter((e) => e.type === 'addresses');
      for (const edge of findingEdges) {
        const finding = graph.nodes.get(edge.to);
        if (!finding) continue;
        const nextPath = [...current.path, finding.id];
        const previousStatus = nodeStatus(graph, finding.id);
        const newStatus = deriveFindingStatus(graph, finding.id);
        const reason = `Finding ${finding.id} is affected because corrective action ${node.id} changed.`;
        const existing = impacted.get(finding.id);
        if (!existing || nextPath.length < existing.path.length) {
          impacted.set(finding.id, { nodeId: finding.id, nodeType: finding.type, previousStatus, newStatus, reason, path: nextPath });
        }
        if (!seen.has(finding.id)) { seen.add(finding.id); queue.push({ nodeId: finding.id, path: nextPath }); }
      }
    }
  }

  // Mark unaffected nodes (excluding changed).
  const unaffectedNodeIds = Array.from(graph.nodes.keys()).filter((id) => id !== changedNodeId && !impacted.has(id));
  return {
    changedNodeId,
    impacted: Array.from(impacted.values()),
    unaffectedNodeIds,
  };
}
