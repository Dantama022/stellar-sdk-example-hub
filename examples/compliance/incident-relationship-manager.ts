/**
 * Validates and manages directed/undirected incident relationships while
 * enforcing authorization for `caused_by`, preventing self-links, cycles, and
 * contradictory relationships (ISSUE-555).
 */
import {
  DEFAULT_AUTHORIZED_ROLES,
  IncidentRecord,
  IncidentRelationship,
  IncidentRelationshipType,
  parseIncidentTimestampMs,
  uniqueSortedStrings,
} from './incident-types';

export class IncidentRelationshipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncidentRelationshipError';
  }
}

const ACYCLIC_TYPES = new Set<IncidentRelationshipType>([
  'caused_by',
  'depends_on',
  'supersedes',
  'duplicate_of',
]);

export interface AddRelationshipInput {
  relationshipId: string;
  sourceIncidentId: string;
  targetIncidentId: string;
  type: IncidentRelationshipType;
  createdAtUtc: string;
  createdBy: string;
  authorizerRole: string;
  rationale: string;
  confirmed?: boolean;
  authorizedCausalRoles?: readonly string[];
}

/** Checks whether `target` can already reach `source` via edges of `type`. */
function createsDirectedCycle(
  existing: readonly IncidentRelationship[],
  type: IncidentRelationshipType,
  source: string,
  target: string,
): boolean {
  const adj = new Map<string, string[]>();
  for (const rel of existing) {
    if (rel.type !== type) continue;
    const list = adj.get(rel.sourceIncidentId) ?? [];
    list.push(rel.targetIncidentId);
    adj.set(rel.sourceIncidentId, list);
  }

  const visited = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === source) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of adj.get(curr) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

/**
 * Validates and appends an incident relationship without mutating inputs.
 */
export function addIncidentRelationship(
  existing: readonly IncidentRelationship[],
  incidents: readonly IncidentRecord[],
  input: AddRelationshipInput,
): IncidentRelationship[] {
  const ids = new Set(incidents.map((i) => i.incidentId));

  if (input.sourceIncidentId === input.targetIncidentId) {
    throw new IncidentRelationshipError(
      `Self-relationship is not permitted for incident "${input.sourceIncidentId}".`,
    );
  }
  if (!ids.has(input.sourceIncidentId)) {
    throw new IncidentRelationshipError(
      `Source incident "${input.sourceIncidentId}" does not exist.`,
    );
  }
  if (!ids.has(input.targetIncidentId)) {
    throw new IncidentRelationshipError(
      `Target incident "${input.targetIncidentId}" does not exist.`,
    );
  }
  if (!input.rationale?.trim()) {
    throw new IncidentRelationshipError('Relationship requires a non-empty rationale.');
  }
  parseIncidentTimestampMs(input.createdAtUtc);

  if (input.type === 'caused_by') {
    const allowed = input.authorizedCausalRoles ?? DEFAULT_AUTHORIZED_ROLES;
    if (!allowed.includes(input.authorizerRole)) {
      throw new IncidentRelationshipError(
        `Role "${input.authorizerRole}" is not authorized to establish a "caused_by" relationship.`,
      );
    }
  }

  const duplicateExists = existing.some(
    (r) =>
      r.type === input.type &&
      r.sourceIncidentId === input.sourceIncidentId &&
      r.targetIncidentId === input.targetIncidentId,
  );
  if (duplicateExists) {
    throw new IncidentRelationshipError(
      `Relationship "${input.sourceIncidentId}" -[${input.type}]-> "${input.targetIncidentId}" already exists.`,
    );
  }

  // Contradiction check: duplicate_of vs supersedes between the same pair.
  const samePairOther = existing.filter(
    (r) =>
      (r.sourceIncidentId === input.sourceIncidentId &&
        r.targetIncidentId === input.targetIncidentId) ||
      (r.sourceIncidentId === input.targetIncidentId &&
        r.targetIncidentId === input.sourceIncidentId),
  );
  for (const other of samePairOther) {
    if (
      (input.type === 'duplicate_of' && other.type === 'supersedes') ||
      (input.type === 'supersedes' && other.type === 'duplicate_of')
    ) {
      throw new IncidentRelationshipError(
        `Contradictory relationship: "${input.type}" conflicts with existing "${other.type}" between "${input.sourceIncidentId}" and "${input.targetIncidentId}".`,
      );
    }
    if (
      (input.type === 'caused_by' && other.type === 'supersedes') ||
      (input.type === 'supersedes' && other.type === 'caused_by')
    ) {
      throw new IncidentRelationshipError(
        `Contradictory relationship: "${input.type}" conflicts with existing "${other.type}".`,
      );
    }
  }

  if (
    ACYCLIC_TYPES.has(input.type) &&
    createsDirectedCycle(existing, input.type, input.sourceIncidentId, input.targetIncidentId)
  ) {
    throw new IncidentRelationshipError(
      `Adding "${input.sourceIncidentId}" -[${input.type}]-> "${input.targetIncidentId}" would create a circular "${input.type}" relationship.`,
    );
  }

  const rel: IncidentRelationship = {
    relationshipId: input.relationshipId,
    sourceIncidentId: input.sourceIncidentId,
    targetIncidentId: input.targetIncidentId,
    type: input.type,
    createdAtUtc: new Date(parseIncidentTimestampMs(input.createdAtUtc)).toISOString(),
    createdBy: input.createdBy,
    authorizerRole: input.authorizerRole,
    rationale: input.rationale,
    confirmed: input.confirmed ?? true,
  };

  return [...existing, rel];
}

/** Synchronizes `relatedIncidentIds` on incident records from confirmed relationships. */
export function syncRelatedIncidentIds(
  incidents: readonly IncidentRecord[],
  relationships: readonly IncidentRelationship[],
): IncidentRecord[] {
  return incidents.map((inc) => {
    const linked = new Set<string>(inc.relatedIncidentIds);
    for (const rel of relationships) {
      if (rel.sourceIncidentId === inc.incidentId) linked.add(rel.targetIncidentId);
      if (rel.targetIncidentId === inc.incidentId) linked.add(rel.sourceIncidentId);
    }
    return {
      ...inc,
      relatedIncidentIds: uniqueSortedStrings([...linked]),
    };
  });
}