/**
 * Application-Level Compliance Investigation Relationship Graph (ISSUE-541).
 *
 * Constructs an in-memory typed entity and correlation graph without requiring
 * an external graph database. Supports relationship-type filtering, BFS depth
 * limits from seed nodes, excluding unrelated nodes, isolated record detection,
 * hub/highly-connected node identification, and deterministic JSON export.
 */

import {
  ALL_RELATIONSHIP_TYPES,
  AuditCorrelationRelationshipType,
  AuditRecordValidationWarning,
  canonicalEvidenceRef,
  canonicalizeAsset,
  canonicalPolicyVersion,
  ComplianceAuditEvent,
  CorrelationConfidenceLevel,
  sortAuditEvents,
  validateAuditEvents,
} from './audit-correlation';
import { correlateDecisions } from './decision-correlation';

export type InvestigationGraphNodeType =
  'decision' | 'transaction' | 'account' | 'asset' | 'evidence' | 'policy' | 'reviewer';

export interface InvestigationGraphNode {
  id: string;
  type: InvestigationGraphNodeType;
  label: string;
  attributes: Record<string, string | number | boolean>;
  degree: number;
}

export interface InvestigationGraphEdge {
  id: string;
  source: string;
  target: string;
  relationshipType: AuditCorrelationRelationshipType;
  edgeKind: 'entity_reference' | 'decision_correlation';
  confidence: CorrelationConfidenceLevel;
  sourceEventIds: string[];
  explanation: string;
}

export interface InvestigationGraphOptions {
  /** Filter edges to only these relationship types. Defaults to all types. */
  relationshipTypes?: AuditCorrelationRelationshipType[];
  /**
   * Optional starting node IDs (e.g. 'decision:dec-01' or bare 'dec-01' which
   * resolves to 'decision:dec-01') for BFS depth-bounded subgraph extraction.
   */
  seedNodeIds?: string[];
  /**
   * Maximum hop count from seedNodeIds. Ignored when seedNodeIds is omitted.
   * Depth 0 returns only seed nodes; depth 1 returns seeds + direct entity/peer
   * neighbors; depth 2 reaches correlated peer decisions through shared entities.
   */
  maxDepth?: number;
  /**
   * When true, excludes nodes not connected to any remaining edge (or outside
   * seedNodeIds reachability when seeds are provided). Default: false without
   * seeds, true when seedNodeIds are supplied.
   */
  excludeUnrelated?: boolean;
  /** Minimum degree to classify a node as highly connected. Default: 3. */
  highConnectivityThreshold?: number;
  /** Optional ISO date range applied before constructing the graph. */
  dateRange?: {
    from?: string;
    to?: string;
  };
}

export interface InvestigationGraphMetrics {
  nodeCount: number;
  edgeCount: number;
  nodeCountsByType: Record<InvestigationGraphNodeType, number>;
  edgeCountsByRelationship: Record<AuditCorrelationRelationshipType, number>;
  isolatedNodeIds: string[];
  isolatedDecisionIds: string[];
  highlyConnectedNodes: Array<{
    nodeId: string;
    type: InvestigationGraphNodeType;
    label: string;
    degree: number;
  }>;
}

export interface InvestigationGraph {
  nodes: InvestigationGraphNode[];
  edges: InvestigationGraphEdge[];
  metrics: InvestigationGraphMetrics;
  appliedFilters: {
    relationshipTypes: AuditCorrelationRelationshipType[];
    seedNodeIds: string[];
    maxDepth: number | null;
    excludeUnrelated: boolean;
    highConnectivityThreshold: number;
  };
  warnings: AuditRecordValidationWarning[];
}

export function makeGraphNodeId(type: InvestigationGraphNodeType, rawId: string): string {
  return `${type}:${rawId}`;
}

function normalizeSeedId(seed: string, existingNodeIds: Set<string>): string {
  if (existingNodeIds.has(seed)) return seed;
  const asDecision = makeGraphNodeId('decision', seed);
  if (existingNodeIds.has(asDecision)) return asDecision;
  return seed;
}

function addOrMergeEdge(
  edges: Map<string, InvestigationGraphEdge>,
  edge: InvestigationGraphEdge,
): void {
  const existing = edges.get(edge.id);
  if (!existing) {
    edges.set(edge.id, edge);
    return;
  }
  existing.sourceEventIds = [
    ...new Set([...existing.sourceEventIds, ...edge.sourceEventIds]),
  ].sort();
}

export function buildInvestigationGraph(
  events: readonly ComplianceAuditEvent[],
  options: InvestigationGraphOptions = {},
): InvestigationGraph {
  const validation = validateAuditEvents(events);
  const warnings = [...validation.warnings];
  const allowedTypes = new Set<AuditCorrelationRelationshipType>(
    options.relationshipTypes ?? ALL_RELATIONSHIP_TYPES,
  );
  const highConnectivityThreshold = Math.max(1, options.highConnectivityThreshold ?? 3);

  const validEvents = sortAuditEvents(
    validation.validEvents.filter((ev) => {
      if (!options.dateRange) return true;
      const ts = Date.parse(ev.timestamp);
      if (Number.isNaN(ts)) return false;
      if (options.dateRange.from && ts < Date.parse(options.dateRange.from)) return false;
      if (options.dateRange.to && ts > Date.parse(options.dateRange.to)) return false;
      return true;
    }),
  );

  const nodeMap = new Map<string, InvestigationGraphNode>();
  const edgeMap = new Map<string, InvestigationGraphEdge>();

  const ensureNode = (
    type: InvestigationGraphNodeType,
    rawId: string,
    label: string,
    attributes: Record<string, string | number | boolean> = {},
  ): string => {
    const id = makeGraphNodeId(type, rawId);
    const existing = nodeMap.get(id);
    if (!existing) {
      nodeMap.set(id, { id, type, label, attributes: { ...attributes }, degree: 0 });
    } else {
      Object.assign(existing.attributes, attributes);
    }
    return id;
  };

  for (const event of validEvents) {
    const decisionNodeId = ensureNode('decision', event.decisionId, event.decisionId, {
      decisionId: event.decisionId,
      latestState: event.decisionState,
    });

    if (allowedTypes.has('shared_transaction') && event.transaction?.transactionHash) {
      const txHash = event.transaction.transactionHash.trim().toLowerCase();
      const txNodeId = ensureNode('transaction', txHash, txHash, {
        transactionHash: txHash,
        ...(event.transaction.network ? { network: event.transaction.network } : {}),
        ...(event.transaction.operationType
          ? { operationType: event.transaction.operationType }
          : {}),
      });
      addOrMergeEdge(edgeMap, {
        id: `edge:${decisionNodeId}->${txNodeId}:shared_transaction`,
        source: decisionNodeId,
        target: txNodeId,
        relationshipType: 'shared_transaction',
        edgeKind: 'entity_reference',
        confidence: 'high',
        sourceEventIds: [event.eventId],
        explanation: `Decision ${event.decisionId} references Stellar transaction ${txHash}.`,
      });
    }

    if (allowedTypes.has('shared_account')) {
      for (const account of event.accounts ?? []) {
        const pk = account.publicKey.trim();
        if (!pk) continue;
        const accNodeId = ensureNode('account', pk, pk, {
          publicKey: pk,
          ...(account.role ? { lastSeenRole: account.role } : {}),
        });
        addOrMergeEdge(edgeMap, {
          id: `edge:${decisionNodeId}->${accNodeId}:shared_account`,
          source: decisionNodeId,
          target: accNodeId,
          relationshipType: 'shared_account',
          edgeKind: 'entity_reference',
          confidence: 'high',
          sourceEventIds: [event.eventId],
          explanation: `Decision ${event.decisionId} references account public key ${pk}.`,
        });
      }
    }

    if (allowedTypes.has('shared_asset')) {
      for (const rawAsset of event.assets ?? []) {
        const asset = canonicalizeAsset(rawAsset);
        const assetNodeId = ensureNode('asset', asset.assetId, asset.assetId, {
          assetId: asset.assetId,
          code: asset.code,
          isNative: asset.isNative,
          ...(asset.issuer ? { issuer: asset.issuer } : {}),
        });
        addOrMergeEdge(edgeMap, {
          id: `edge:${decisionNodeId}->${assetNodeId}:shared_asset`,
          source: decisionNodeId,
          target: assetNodeId,
          relationshipType: 'shared_asset',
          edgeKind: 'entity_reference',
          confidence: asset.isNative ? 'medium' : asset.issuer ? 'high' : 'low',
          sourceEventIds: [event.eventId],
          explanation: `Decision ${event.decisionId} references Stellar asset ${asset.assetId}.`,
        });
      }
    }

    if (allowedTypes.has('shared_evidence')) {
      for (const evRef of event.evidence ?? []) {
        const canonical = canonicalEvidenceRef(evRef);
        const evNodeId = ensureNode('evidence', canonical, canonical, {
          evidenceId: evRef.evidenceId,
          ...(evRef.revisionId ? { revisionId: evRef.revisionId } : {}),
          ...(evRef.category ? { category: evRef.category } : {}),
        });
        addOrMergeEdge(edgeMap, {
          id: `edge:${decisionNodeId}->${evNodeId}:shared_evidence`,
          source: decisionNodeId,
          target: evNodeId,
          relationshipType: 'shared_evidence',
          edgeKind: 'entity_reference',
          confidence: evRef.revisionId ? 'high' : 'medium',
          sourceEventIds: [event.eventId],
          explanation: `Decision ${event.decisionId} references evidence ${canonical}.`,
        });
      }
    }

    if (
      allowedTypes.has('shared_policy_version') &&
      event.policy?.policyId &&
      event.policy.version
    ) {
      const policyKey = canonicalPolicyVersion(event.policy);
      const policyNodeId = ensureNode('policy', policyKey, policyKey, {
        policyId: event.policy.policyId,
        version: event.policy.version,
        ...(event.policy.ruleSet ? { ruleSet: event.policy.ruleSet } : {}),
      });
      addOrMergeEdge(edgeMap, {
        id: `edge:${decisionNodeId}->${policyNodeId}:shared_policy_version`,
        source: decisionNodeId,
        target: policyNodeId,
        relationshipType: 'shared_policy_version',
        edgeKind: 'entity_reference',
        confidence: 'medium',
        sourceEventIds: [event.eventId],
        explanation: `Decision ${event.decisionId} was evaluated under policy ${policyKey}.`,
      });
    }

    const reviewerId =
      event.reviewer?.reviewerId?.trim() ??
      (event.eventType === 'evidence_review' ||
      event.eventType === 'human_approval' ||
      event.eventType === 'appeal_reconsideration' ||
      event.eventType === 'approval_recorded'
        ? event.actorId.trim()
        : undefined);

    if (allowedTypes.has('shared_reviewer') && reviewerId) {
      const revNodeId = ensureNode('reviewer', reviewerId, reviewerId, {
        reviewerId,
        ...(event.reviewer?.role ? { lastSeenRole: event.reviewer.role } : {}),
      });
      addOrMergeEdge(edgeMap, {
        id: `edge:${decisionNodeId}->${revNodeId}:shared_reviewer`,
        source: decisionNodeId,
        target: revNodeId,
        relationshipType: 'shared_reviewer',
        edgeKind: 'entity_reference',
        confidence: 'medium',
        sourceEventIds: [event.eventId],
        explanation: `Reviewer ${reviewerId} participated in decision ${event.decisionId}.`,
      });
    }
  }

  // Add direct decision-to-decision correlation edges for appeals & remediations.
  const directRelationTypes: AuditCorrelationRelationshipType[] = [];
  if (allowedTypes.has('related_appeal')) directRelationTypes.push('related_appeal');
  if (allowedTypes.has('related_remediation')) directRelationTypes.push('related_remediation');

  if (directRelationTypes.length > 0) {
    const corrReport = correlateDecisions(validEvents, {
      relationshipTypes: directRelationTypes,
      dateRange: options.dateRange,
    });
    for (const corr of corrReport.correlations) {
      const src = makeGraphNodeId('decision', corr.decisionIds[0]);
      const dst = makeGraphNodeId('decision', corr.decisionIds[1]);
      if (nodeMap.has(src) && nodeMap.has(dst)) {
        addOrMergeEdge(edgeMap, {
          id: `edge:${src}<->${dst}:${corr.relationshipType}:${corr.matchingFields[0]?.matchedValue ?? ''}`,
          source: src,
          target: dst,
          relationshipType: corr.relationshipType,
          edgeKind: 'decision_correlation',
          confidence: corr.confidence,
          sourceEventIds: corr.sourceEventIds,
          explanation: corr.explanation,
        });
      }
    }
  }

  // Build undirected adjacency list for traversal, depth limiting, and metrics.
  const adjacency = new Map<string, Set<string>>();
  for (const nodeId of nodeMap.keys()) {
    adjacency.set(nodeId, new Set());
  }
  for (const edge of edgeMap.values()) {
    adjacency.get(edge.source)?.add(edge.target);
    adjacency.get(edge.target)?.add(edge.source);
  }

  const normalizedSeeds = (options.seedNodeIds ?? []).map((s) =>
    normalizeSeedId(s, new Set(nodeMap.keys())),
  );
  const excludeUnrelated = options.excludeUnrelated ?? normalizedSeeds.length > 0;
  const maxDepth = options.maxDepth !== undefined ? Math.max(0, options.maxDepth) : null;

  let retainedNodeIds = new Set<string>(nodeMap.keys());

  if (normalizedSeeds.length > 0) {
    const visited = new Set<string>();
    const queue: Array<{ id: string; depth: number }> = [];

    for (const seed of normalizedSeeds) {
      if (nodeMap.has(seed) && !visited.has(seed)) {
        visited.add(seed);
        queue.push({ id: seed, depth: 0 });
      }
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (maxDepth !== null && current.depth >= maxDepth) {
        continue;
      }
      for (const neighbor of adjacency.get(current.id) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push({ id: neighbor, depth: current.depth + 1 });
        }
      }
    }

    if (excludeUnrelated) {
      retainedNodeIds = visited;
    }
  }

  // Filter edges to retained nodes.
  let finalEdges = [...edgeMap.values()].filter(
    (edge) => retainedNodeIds.has(edge.source) && retainedNodeIds.has(edge.target),
  );

  // If excludeUnrelated is true without seeds, exclude degree-0 nodes.
  if (excludeUnrelated && normalizedSeeds.length === 0) {
    const connected = new Set<string>();
    for (const edge of finalEdges) {
      connected.add(edge.source);
      connected.add(edge.target);
    }
    retainedNodeIds = connected;
    finalEdges = finalEdges.filter(
      (edge) => retainedNodeIds.has(edge.source) && retainedNodeIds.has(edge.target),
    );
  }

  // Compute final degrees on the retained subgraph.
  const degreeMap = new Map<string, number>();
  const finalAdj = new Map<string, Set<string>>();
  for (const nodeId of retainedNodeIds) {
    degreeMap.set(nodeId, 0);
    finalAdj.set(nodeId, new Set());
  }
  for (const edge of finalEdges) {
    degreeMap.set(edge.source, (degreeMap.get(edge.source) ?? 0) + 1);
    degreeMap.set(edge.target, (degreeMap.get(edge.target) ?? 0) + 1);
    finalAdj.get(edge.source)?.add(edge.target);
    finalAdj.get(edge.target)?.add(edge.source);
  }

  const finalNodes = [...retainedNodeIds]
    .map((id) => {
      const node = nodeMap.get(id)!;
      return {
        ...node,
        degree: degreeMap.get(id) ?? 0,
      };
    })
    .sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));

  finalEdges.sort((a, b) => a.id.localeCompare(b.id));

  // Detect isolated nodes (degree 0) and isolated decisions (no path to any other decision).
  const isolatedNodeIds = finalNodes
    .filter((node) => node.degree === 0)
    .map((node) => node.id)
    .sort();

  const isolatedDecisionIds: string[] = [];
  for (const node of finalNodes) {
    if (node.type !== 'decision') continue;
    const seen = new Set<string>([node.id]);
    const queue = [node.id];
    let reachesAnotherDecision = false;

    while (queue.length > 0 && !reachesAnotherDecision) {
      const cur = queue.shift()!;
      for (const next of finalAdj.get(cur) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        const nextNode = nodeMap.get(next);
        if (nextNode?.type === 'decision') {
          reachesAnotherDecision = true;
          break;
        }
        queue.push(next);
      }
    }

    if (!reachesAnotherDecision) {
      isolatedDecisionIds.push(node.label);
    }
  }
  isolatedDecisionIds.sort();

  const nodeCountsByType: Record<InvestigationGraphNodeType, number> = {
    decision: 0,
    transaction: 0,
    account: 0,
    asset: 0,
    evidence: 0,
    policy: 0,
    reviewer: 0,
  };
  for (const node of finalNodes) {
    nodeCountsByType[node.type] += 1;
  }

  const edgeCountsByRelationship: Record<AuditCorrelationRelationshipType, number> = {
    shared_transaction: 0,
    shared_account: 0,
    shared_asset: 0,
    shared_evidence: 0,
    shared_policy_version: 0,
    shared_reviewer: 0,
    related_appeal: 0,
    related_remediation: 0,
  };
  for (const edge of finalEdges) {
    edgeCountsByRelationship[edge.relationshipType] += 1;
  }

  const highlyConnectedNodes = finalNodes
    .filter((node) => node.degree >= highConnectivityThreshold)
    .map((node) => ({
      nodeId: node.id,
      type: node.type,
      label: node.label,
      degree: node.degree,
    }))
    .sort((a, b) => b.degree - a.degree || a.nodeId.localeCompare(b.nodeId));

  return {
    nodes: finalNodes,
    edges: finalEdges,
    metrics: {
      nodeCount: finalNodes.length,
      edgeCount: finalEdges.length,
      nodeCountsByType,
      edgeCountsByRelationship,
      isolatedNodeIds,
      isolatedDecisionIds,
      highlyConnectedNodes,
    },
    appliedFilters: {
      relationshipTypes: [...allowedTypes].sort(),
      seedNodeIds: normalizedSeeds,
      maxDepth,
      excludeUnrelated,
      highConnectivityThreshold,
    },
    warnings,
  };
}

/**
 * Exports an InvestigationGraph as deterministic formatted JSON.
 */
export function exportInvestigationGraphJson(graph: InvestigationGraph): string {
  return JSON.stringify(graph, null, 2);
}
