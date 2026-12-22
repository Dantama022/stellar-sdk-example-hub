export type NodeType =
  | 'finding'
  | 'corrective_action'
  | 'requirement'
  | 'evidence'
  | 'verification_result';

export type RelationshipType =
  | 'addresses'
  | 'requires'
  | 'supported_by'
  | 'verified_by'
  | 'supersedes';

export interface GraphNodeBase {
  id: string;
  type: NodeType;
  label?: string;
  metadata?: Record<string, unknown>;
}

export interface FindingNode extends GraphNodeBase {
  type: 'finding';
  severity?: 'low' | 'medium' | 'high' | 'critical';
  status?: 'open' | 'remediated' | 'verified' | 'rejected';
}

export interface CorrectiveActionNode extends GraphNodeBase {
  type: 'corrective_action';
  status?: 'planned' | 'in_progress' | 'completed';
}

export interface RequirementNode extends GraphNodeBase {
  type: 'requirement';
  status?: 'unsatisfied' | 'satisfied' | 'failed' | 'inconclusive';
}

export interface EvidenceNode extends GraphNodeBase {
  type: 'evidence';
  evidenceType?: string;
  verificationStatus?: 'verified' | 'unverified' | 'invalid' | 'stale' | 'pending';
}

export interface VerificationResultNode extends GraphNodeBase {
  type: 'verification_result';
  status?: 'passed' | 'failed' | 'inconclusive' | 'requires_manual_review';
}

export type ComplianceGraphNode =
  | FindingNode
  | CorrectiveActionNode
  | RequirementNode
  | EvidenceNode
  | VerificationResultNode;

export interface DependencyEdge {
  id: string;
  from: string;
  to: string;
  type: RelationshipType;
  metadata?: Record<string, unknown>;
}

export interface ComplianceDependencyGraph {
  nodes: Map<string, ComplianceGraphNode>;
  edges: DependencyEdge[];
  adjacency: Map<string, DependencyEdge[]>; // outgoing
  reverseAdjacency: Map<string, DependencyEdge[]>; // incoming
}

export interface GraphBuildIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  nodeIds?: string[];
  edgeIds?: string[];
}

export interface GraphBuildResult {
  graph: ComplianceDependencyGraph;
  issues: GraphBuildIssue[];
}

export interface ImpactedNode {
  nodeId: string;
  nodeType: NodeType;
  previousStatus?: string;
  newStatus?: string;
  reason: string;
  path: string[];
}

export interface ImpactAnalysisResult {
  changedNodeId: string;
  impacted: ImpactedNode[];
  unaffectedNodeIds: string[];
}

export interface TracePath {
  nodes: string[];
  edges: string[];
}

export interface TraceabilityReport {
  reportId: string;
  timestamp: string;
  summary: {
    nodeCount: number;
    edgeCount: number;
    nodesByType: Record<string, number>;
    edgesByType: Record<string, number>;
  };
  integrityIssues: GraphBuildIssue[];
  orphanedEvidence: string[];
  requirementsWithoutEvidence: string[];
  correctiveActionsWithoutRequirements: string[];
  findingsWithoutRemediation: string[];
  incompleteDependencyChains: Array<{ nodeId: string; reason: string }>;
  evidenceReuse: Array<{ evidenceId: string; usedByRequirementIds: string[] }>;
  impactAnalysis?: ImpactAnalysisResult;
  verificationTraceabilityPaths: Array<{ verificationResultId: string; path: string[] }>;
}

export const RELATIONSHIP_RULES: Record<RelationshipType, { from: NodeType[]; to: NodeType[]; acyclic: boolean }> = {
  addresses: { from: ['corrective_action'], to: ['finding'], acyclic: true },
  requires: { from: ['corrective_action'], to: ['requirement'], acyclic: true },
  supported_by: { from: ['requirement'], to: ['evidence'], acyclic: true },
  verified_by: { from: ['requirement', 'corrective_action'], to: ['verification_result'], acyclic: true },
  supersedes: { from: ['evidence', 'verification_result'], to: ['evidence', 'verification_result'], acyclic: true },
};

export function createEmptyGraph(): ComplianceDependencyGraph {
  return {
    nodes: new Map(),
    edges: [],
    adjacency: new Map(),
    reverseAdjacency: new Map(),
  };
}
