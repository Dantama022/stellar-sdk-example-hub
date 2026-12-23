/**
 * Cross-service anomaly correlator grouping related anomalies into incident
 * candidates using temporal proximity PLUS structural evidence (direct or
 * transitive dependencies, shared dependencies, or same-service cascade).
 *
 * Temporal proximity alone is deliberately insufficient to merge findings,
 * preventing unrelated concurrent anomalies from being falsely grouped (ISSUE-554).
 */
import {
  ANOMALY_SEVERITY_RANK,
  AnomalyFinding,
  CorrelationAnalysisResult,
  CorrelationConfig,
  CorrelationLinkType,
  CorrelationRelationship,
  IncidentCandidate,
  ServiceDependencyEdge,
  roundAnomalyNumber,
} from './anomaly-types';

const CORRELATION_DISCLAIMER =
  'Correlation reflects temporal and structural proximity only and does not prove causation.';

export function buildDefaultCorrelationConfig(
  overrides: Partial<CorrelationConfig> = {},
): CorrelationConfig {
  return {
    timeWindowSeconds: 300,
    minScoreToCorrelate: 0.5,
    temporalWeight: 0.25,
    directDependencyWeight: 0.45,
    transitiveDependencyWeight: 0.3,
    sharedDependencyWeight: 0.35,
    sameServiceWeight: 0.4,
    sharedMetricWeight: 0.2,
    ...overrides,
  };
}

/** BFS shortest dependency path from `fromService` to `toService` (downstream -> upstream). */
export function findDependencyPath(
  fromService: string,
  toService: string,
  edges: readonly ServiceDependencyEdge[],
): string[] | null {
  if (fromService === toService) {
    return [fromService];
  }
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adj.get(edge.fromServiceId) ?? [];
    list.push(edge.toServiceId);
    adj.set(edge.fromServiceId, list);
  }

  const visited = new Set<string>([fromService]);
  const queue: string[][] = [[fromService]];

  while (queue.length > 0) {
    const path = queue.shift()!;
    const current = path[path.length - 1];
    const nexts = (adj.get(current) ?? []).sort();
    for (const next of nexts) {
      if (next === toService) {
        return [...path, next];
      }
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...path, next]);
      }
    }
  }

  return null;
}

/** Collects all direct and transitive upstream dependencies for `serviceId`. */
export function getTransitiveDependencies(
  serviceId: string,
  edges: readonly ServiceDependencyEdge[],
): Set<string> {
  const result = new Set<string>();
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adj.get(edge.fromServiceId) ?? [];
    list.push(edge.toServiceId);
    adj.set(edge.fromServiceId, list);
  }

  const stack = [...(adj.get(serviceId) ?? [])];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (result.has(curr) || curr === serviceId) continue;
    result.add(curr);
    for (const next of adj.get(curr) ?? []) {
      stack.push(next);
    }
  }
  return result;
}

export function correlateAnomalies(
  findings: readonly AnomalyFinding[],
  dependencies: readonly ServiceDependencyEdge[],
  config: CorrelationConfig = buildDefaultCorrelationConfig(),
): CorrelationAnalysisResult {
  const ordered = [...findings].sort(
    (a, b) => a.timestampMs - b.timestampMs || a.findingId.localeCompare(b.findingId),
  );

  const depsCache = new Map<string, Set<string>>();
  for (const f of ordered) {
    if (!depsCache.has(f.serviceId)) {
      depsCache.set(f.serviceId, getTransitiveDependencies(f.serviceId, dependencies));
    }
  }

  const relationships: CorrelationRelationship[] = [];
  const parent = new Map<string, string>();
  const findRoot = (id: string): string => {
    const p = parent.get(id) ?? id;
    if (p === id) return id;
    const root = findRoot(p);
    parent.set(id, root);
    return root;
  };
  const union = (a: string, b: string): void => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) {
      if (ra.localeCompare(rb) <= 0) {
        parent.set(rb, ra);
      } else {
        parent.set(ra, rb);
      }
    }
  };

  for (const f of ordered) {
    parent.set(f.findingId, f.findingId);
  }

  let relSeq = 1;
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const a = ordered[i];
      const b = ordered[j];
      const deltaSeconds = roundAnomalyNumber(Math.abs(b.timestampMs - a.timestampMs) / 1000);
      if (deltaSeconds > config.timeWindowSeconds) {
        continue;
      }

      let score = config.temporalWeight;
      const reasons: string[] = [
        `within ${deltaSeconds}s (window=${config.timeWindowSeconds}s)`,
      ];
      let linkType: CorrelationLinkType | null = null;
      let dependencyPath: string[] | null = null;
      let sharedDependencies: string[] = [];

      if (a.serviceId === b.serviceId) {
        score += config.sameServiceWeight;
        linkType = 'same_service_cascade';
        reasons.push(`same service "${a.serviceId}"`);
      } else {
        const pathAtoB = findDependencyPath(a.serviceId, b.serviceId, dependencies);
        const pathBtoA = findDependencyPath(b.serviceId, a.serviceId, dependencies);
        const chosenPath = pathAtoB ?? pathBtoA;

        if (chosenPath) {
          dependencyPath = chosenPath;
          if (chosenPath.length === 2) {
            score += config.directDependencyWeight;
            linkType = 'dependency_propagation';
            reasons.push(`direct dependency path ${chosenPath.join(' -> ')}`);
          } else {
            score += config.transitiveDependencyWeight;
            linkType = 'transitive_dependency';
            reasons.push(`transitive dependency path ${chosenPath.join(' -> ')}`);
          }
        } else {
          const depsA = depsCache.get(a.serviceId)!;
          const depsB = depsCache.get(b.serviceId)!;
          sharedDependencies = [...depsA].filter((d) => depsB.has(d)).sort();
          if (sharedDependencies.length > 0) {
            score += config.sharedDependencyWeight;
            linkType = 'shared_dependency';
            reasons.push(`shared upstream dependency (${sharedDependencies.join(', ')})`);
          }
        }
      }

      if (a.metricName === b.metricName) {
        score += config.sharedMetricWeight;
        if (!linkType) {
          linkType = 'shared_metric_context';
        }
        reasons.push(`shared metric "${a.metricName}"`);
      }

      const cappedScore = roundAnomalyNumber(Math.min(1, score), 2);
      // Temporal proximity alone (or with shared metric only) must stay below minScoreToCorrelate.
      if (cappedScore < config.minScoreToCorrelate || !linkType) {
        continue;
      }

      relationships.push({
        relationshipId: `rel-${String(relSeq++).padStart(4, '0')}`,
        sourceFindingId: a.findingId,
        targetFindingId: b.findingId,
        linkType,
        score: cappedScore,
        timeDeltaSeconds: deltaSeconds,
        sharedDependencies,
        dependencyPath,
        explanation: `Linked "${a.findingId}" and "${b.findingId}" (score=${cappedScore}): ${reasons.join('; ')}.`,
        causationDisclaimer: CORRELATION_DISCLAIMER,
      });
      union(a.findingId, b.findingId);
    }
  }

  // Build connected components.
  const groups = new Map<string, AnomalyFinding[]>();
  for (const f of ordered) {
    const root = findRoot(f.findingId);
    const list = groups.get(root) ?? [];
    list.push(f);
    groups.set(root, list);
  }

  const incidentCandidates: IncidentCandidate[] = [];
  const uncorrelatedFindingIds: string[] = [];
  let candSeq = 1;

  for (const root of [...groups.keys()].sort()) {
    const members = groups.get(root)!.sort(
      (a, b) => a.timestampMs - b.timestampMs || a.findingId.localeCompare(b.findingId),
    );
    const memberIds = new Set(members.map((m) => m.findingId));
    const memberRels = relationships.filter(
      (r) => memberIds.has(r.sourceFindingId) && memberIds.has(r.targetFindingId),
    );

    if (members.length === 1) {
      uncorrelatedFindingIds.push(members[0].findingId);
    }

    const affectedServices = [...new Set(members.map((m) => m.serviceId))].sort();
    const affectedMetrics = [...new Set(members.map((m) => m.metricName))].sort();
    const sharedDeps = [
      ...new Set(memberRels.flatMap((r) => r.sharedDependencies)),
    ].sort();
    const highestSeverity = [...members].sort(
      (a, b) => ANOMALY_SEVERITY_RANK[a.severity] - ANOMALY_SEVERITY_RANK[b.severity],
    )[0].severity;

    incidentCandidates.push({
      candidateId: `inc-cand-${String(candSeq++).padStart(3, '0')}`,
      findingIds: members.map((m) => m.findingId),
      affectedServices,
      affectedMetrics,
      windowStartUtc: members[0].windowStartUtc,
      windowEndUtc: members[members.length - 1].windowEndUtc,
      highestSeverity,
      relationshipIds: memberRels.map((r) => r.relationshipId),
      sharedDependencies: sharedDeps,
      isMultiFinding: members.length > 1,
      summary:
        members.length > 1
          ? `Correlated ${members.length} anomaly findings across ${affectedServices.length} service(s): ${affectedServices.join(', ')}.`
          : `Isolated anomaly on ${affectedServices[0]} (${affectedMetrics[0]}): no cross-service correlation exceeded threshold ${config.minScoreToCorrelate}.`,
      causationDisclaimer: CORRELATION_DISCLAIMER,
    });
  }

  return {
    relationships,
    incidentCandidates,
    uncorrelatedFindingIds: uncorrelatedFindingIds.sort(),
  };
}