import {
  ComplianceDependencyGraph,
  GraphBuildIssue,
  RELATIONSHIP_RULES,
  RelationshipType,
} from './evidence-dependency-graph';

export interface GraphValidationResult {
  issues: GraphBuildIssue[];
  orphanedEvidence: string[];
  requirementsWithoutEvidence: string[];
  correctiveActionsWithoutRequirements: string[];
  findingsWithoutRemediation: string[];
}

function nodesByType(graph: ComplianceDependencyGraph, type: ComplianceDependencyGraph['nodes'] extends Map<string, infer N> ? N['type'] : never): string[] {
  return Array.from(graph.nodes.values()).filter((n) => n.type === type).map((n) => n.id);
}

export function detectCyclesForType(graph: ComplianceDependencyGraph, edgeType: RelationshipType): string[][] {
  const rule = RELATIONSHIP_RULES[edgeType];
  if (!rule || !rule.acyclic) return [];

  const adj = new Map<string, string[]>();
  for (const node of graph.nodes.keys()) adj.set(node, []);
  for (const edge of graph.edges) {
    if (edge.type === edgeType) {
      adj.get(edge.from)!.push(edge.to);
    }
  }

  const color = new Map<string, 0 | 1 | 2>();
  for (const n of graph.nodes.keys()) color.set(n, 0);
  const stack: string[] = [];
  const cycles: string[][] = [];

  const dfs = (u: string) => {
    color.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) || []) {
      if (!color.has(v)) continue;
      if (color.get(v) === 0) {
        dfs(v);
      } else if (color.get(v) === 1) {
        const idx = stack.indexOf(v);
        if (idx >= 0) cycles.push([...stack.slice(idx), v]);
      }
    }
    stack.pop();
    color.set(u, 2);
  };

  for (const n of graph.nodes.keys()) {
    if (color.get(n) === 0) dfs(n);
  }
  return cycles;
}

export function validateGraph(graph: ComplianceDependencyGraph): GraphValidationResult {
  const issues: GraphBuildIssue[] = [];

  // Broken references (defensive; builder should catch most).
  for (const edge of graph.edges) {
    if (!graph.nodes.has(edge.from) || !graph.nodes.has(edge.to)) {
      issues.push({
        level: 'error',
        code: 'BROKEN_REFERENCE',
        message: `Broken reference on edge ${edge.id}.`,
        edgeIds: [edge.id],
      });
    }
  }

  // Cycles only for relationship types that require acyclicity.
  for (const edgeType of Object.keys(RELATIONSHIP_RULES) as RelationshipType[]) {
    const cycles = detectCyclesForType(graph, edgeType);
    for (const cycle of cycles) {
      issues.push({
        level: 'error',
        code: 'CIRCULAR_DEPENDENCY',
        message: `Circular dependency detected for ${edgeType}: ${cycle.join(' -> ')}`,
        nodeIds: cycle,
      });
    }
  }

  const evidenceIds = nodesByType(graph, 'evidence');
  const requirementIds = nodesByType(graph, 'requirement');
  const actionIds = nodesByType(graph, 'corrective_action');
  const findingIds = nodesByType(graph, 'finding');

  const orphanedEvidence = evidenceIds.filter((id) => (graph.reverseAdjacency.get(id) || []).filter((e) => e.type === 'supported_by').length === 0);
  for (const id of orphanedEvidence) {
    issues.push({
      level: 'warning',
      code: 'ORPHANED_EVIDENCE',
      message: `Evidence ${id} is not linked to any requirement.`,
      nodeIds: [id],
    });
  }

  const requirementsWithoutEvidence = requirementIds.filter((id) => (graph.adjacency.get(id) || []).filter((e) => e.type === 'supported_by').length === 0);
  for (const id of requirementsWithoutEvidence) {
    issues.push({
      level: 'warning',
      code: 'REQUIREMENT_WITHOUT_EVIDENCE',
      message: `Requirement ${id} has no supporting evidence.`,
      nodeIds: [id],
    });
  }

  const correctiveActionsWithoutRequirements = actionIds.filter((id) => (graph.adjacency.get(id) || []).filter((e) => e.type === 'requires').length === 0);
  for (const id of correctiveActionsWithoutRequirements) {
    issues.push({
      level: 'warning',
      code: 'ACTION_WITHOUT_REQUIREMENT',
      message: `Corrective action ${id} has no verification requirements.`,
      nodeIds: [id],
    });
  }

  const findingsWithoutRemediation = findingIds.filter((id) => (graph.reverseAdjacency.get(id) || []).filter((e) => e.type === 'addresses').length === 0);
  for (const id of findingsWithoutRemediation) {
    issues.push({
      level: 'warning',
      code: 'FINDING_WITHOUT_REMEDIATION',
      message: `Finding ${id} has no corrective action.`,
      nodeIds: [id],
    });
  }

  return {
    issues,
    orphanedEvidence,
    requirementsWithoutEvidence,
    correctiveActionsWithoutRequirements,
    findingsWithoutRemediation,
  };
}
