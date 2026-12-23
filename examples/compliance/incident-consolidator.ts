/**
 * Performs explicit, authorized consolidation of confirmed duplicate incidents.
 * Preserves the original duplicate incident ID and immutable history, merges
 * signals/services without duplication, reconciles severity, and flags owner
 * or status conflicts instead of silently overwriting decisions (ISSUE-555).
 */
import { addIncidentRelationship } from './incident-relationship-manager';
import {
  ConsolidationConflict,
  ConsolidationDecision,
  ConsolidationRequest,
  DEFAULT_AUTHORIZED_ROLES,
  IncidentRecord,
  IncidentRelationship,
  IncidentStatus,
  higherSeverity,
  parseIncidentTimestampMs,
  uniqueSortedStrings,
} from './incident-types';

export class IncidentConsolidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncidentConsolidationError';
  }
}

const STATUS_ACTIVITY_RANK: Record<IncidentStatus, number> = {
  investigating: 0,
  acknowledged: 1,
  open: 2,
  resolved: 3,
  closed: 4,
};

export interface ConsolidateResult {
  survivor: IncidentRecord;
  consolidatedRecord: IncidentRecord;
  incidents: IncidentRecord[];
  relationships: IncidentRelationship[];
  decision: ConsolidationDecision;
}

export function consolidateDuplicateIncidents(
  incidents: readonly IncidentRecord[],
  relationships: readonly IncidentRelationship[],
  survivorIncidentId: string,
  duplicateIncidentId: string,
  request: ConsolidationRequest,
  authorizedRoles: readonly string[] = DEFAULT_AUTHORIZED_ROLES,
): ConsolidateResult {
  if (survivorIncidentId === duplicateIncidentId) {
    throw new IncidentConsolidationError('Cannot consolidate an incident into itself.');
  }
  if (!request.authorizedBy?.trim() || !request.reason?.trim()) {
    throw new IncidentConsolidationError(
      'Consolidation requires explicit authorizedBy and reason fields.',
    );
  }
  if (!authorizedRoles.includes(request.authorizerRole)) {
    throw new IncidentConsolidationError(
      `Role "${request.authorizerRole}" is not authorized to consolidate incidents.`,
    );
  }
  parseIncidentTimestampMs(request.decidedAtUtc);

  const survivorIdx = incidents.findIndex((i) => i.incidentId === survivorIncidentId);
  const duplicateIdx = incidents.findIndex((i) => i.incidentId === duplicateIncidentId);
  if (survivorIdx === -1) {
    throw new IncidentConsolidationError(`Survivor incident "${survivorIncidentId}" not found.`);
  }
  if (duplicateIdx === -1) {
    throw new IncidentConsolidationError(`Duplicate incident "${duplicateIncidentId}" not found.`);
  }

  const survivor = incidents[survivorIdx];
  const duplicate = incidents[duplicateIdx];

  if (survivor.consolidatedIntoIncidentId !== null) {
    throw new IncidentConsolidationError(
      `Survivor "${survivorIncidentId}" was already consolidated into "${survivor.consolidatedIntoIncidentId}".`,
    );
  }
  if (duplicate.consolidatedIntoIncidentId !== null) {
    throw new IncidentConsolidationError(
      `Duplicate "${duplicateIncidentId}" was already consolidated into "${duplicate.consolidatedIntoIncidentId}".`,
    );
  }

  const conflicts: ConsolidationConflict[] = [];
  let seq = 1;

  // Reconcile status without silently hiding divergence.
  let reconciledStatus: IncidentStatus = survivor.status;
  if (survivor.status !== duplicate.status) {
    const strategy = request.statusResolutionStrategy ?? 'keep_survivor';
    if (strategy === 'explicit') {
      if (!request.explicitTargetStatus) {
        throw new IncidentConsolidationError(
          'statusResolutionStrategy="explicit" requires explicitTargetStatus.',
        );
      }
      reconciledStatus = request.explicitTargetStatus;
    } else if (strategy === 'prefer_more_active') {
      reconciledStatus =
        STATUS_ACTIVITY_RANK[duplicate.status] < STATUS_ACTIVITY_RANK[survivor.status]
          ? duplicate.status
          : survivor.status;
    } else {
      reconciledStatus = survivor.status;
    }

    conflicts.push({
      conflictId: `cc-${request.decisionId}-${seq++}`,
      type: 'status_divergence',
      survivorIncidentId,
      duplicateIncidentId,
      survivorValue: survivor.status,
      duplicateValue: duplicate.status,
      resolution: `Applied "${strategy}" -> "${reconciledStatus}" (original duplicate status retained on immutable record).`,
    });
  }

  // Reconcile owner without silently overwriting conflicting assignments.
  let reconciledOwner: string | null = survivor.owner;
  if (request.preferredOwner !== undefined) {
    reconciledOwner = request.preferredOwner;
  } else if (survivor.owner && duplicate.owner && survivor.owner !== duplicate.owner) {
    conflicts.push({
      conflictId: `cc-${request.decisionId}-${seq++}`,
      type: 'ownership_conflict',
      survivorIncidentId,
      duplicateIncidentId,
      survivorValue: survivor.owner,
      duplicateValue: duplicate.owner,
      resolution: `Preserved survivor owner "${survivor.owner}"; review handoff from "${duplicate.owner}".`,
    });
  } else if (!survivor.owner && duplicate.owner) {
    reconciledOwner = duplicate.owner;
  }

  const reconciledSeverity = higherSeverity(survivor.severity, duplicate.severity);
  const combinedSignalRefs = uniqueSortedStrings([...survivor.signalRefs, ...duplicate.signalRefs]);
  const combinedAffectedServices = uniqueSortedStrings([
    ...survivor.affectedServices,
    ...duplicate.affectedServices,
  ]);
  const combinedDeps = uniqueSortedStrings([
    ...survivor.dependencyRefs,
    ...duplicate.dependencyRefs,
  ]);
  const secondaryCategories = [
    ...new Set([
      ...survivor.secondaryCategories,
      duplicate.category,
      ...duplicate.secondaryCategories,
    ]),
  ]
    .filter((c) => c !== survivor.category)
    .sort();

  const consolidatedFromIds = uniqueSortedStrings([
    ...survivor.consolidatedFromIncidentIds,
    duplicate.incidentId,
    ...duplicate.consolidatedFromIncidentIds,
  ]);

  const earliestDetectedMs = Math.min(survivor.detectedAtMs, duplicate.detectedAtMs);
  const earliestDetectedUtc =
    earliestDetectedMs === survivor.detectedAtMs ? survivor.detectedAtUtc : duplicate.detectedAtUtc;

  const decidedAtIso = new Date(parseIncidentTimestampMs(request.decidedAtUtc)).toISOString();

  const updatedSurvivor: IncidentRecord = {
    ...survivor,
    severity: reconciledSeverity,
    status: reconciledStatus,
    owner: reconciledOwner,
    affectedServices: combinedAffectedServices,
    dependencyRefs: combinedDeps,
    secondaryCategories,
    signalRefs: combinedSignalRefs,
    detectedAtMs: earliestDetectedMs,
    detectedAtUtc: earliestDetectedUtc,
    relatedIncidentIds: uniqueSortedStrings([
      ...survivor.relatedIncidentIds,
      duplicate.incidentId,
    ]),
    consolidatedFromIncidentIds: consolidatedFromIds,
    history: [
      ...survivor.history,
      {
        entryId: `hist-${survivor.incidentId}-${String(survivor.history.length + 1).padStart(3, '0')}`,
        incidentId: survivor.incidentId,
        timestampUtc: decidedAtIso,
        actor: request.authorizedBy,
        action: 'consolidated_survivor',
        fromStatus: survivor.status,
        toStatus: reconciledStatus,
        relatedIncidentId: duplicate.incidentId,
        detail: `Consolidated duplicate "${duplicate.incidentId}" (${request.decisionId}): ${request.reason}`,
      },
    ],
    preservedSourceHistory: {
      ...survivor.preservedSourceHistory,
      ...duplicate.preservedSourceHistory,
      [duplicate.incidentId]: [...duplicate.history],
    },
  };

  // Keep the duplicate record intact with its original ID, status, owner, and prior history.
  const updatedDuplicate: IncidentRecord = {
    ...duplicate,
    relatedIncidentIds: uniqueSortedStrings([
      ...duplicate.relatedIncidentIds,
      survivor.incidentId,
    ]),
    consolidatedIntoIncidentId: survivor.incidentId,
    history: [
      ...duplicate.history,
      {
        entryId: `hist-${duplicate.incidentId}-${String(duplicate.history.length + 1).padStart(3, '0')}`,
        incidentId: duplicate.incidentId,
        timestampUtc: decidedAtIso,
        actor: request.authorizedBy,
        action: 'consolidated_duplicate',
        relatedIncidentId: survivor.incidentId,
        detail: `Marked consolidated into survivor "${survivor.incidentId}" (${request.decisionId}): ${request.reason}`,
      },
    ],
  };

  const nextIncidents = incidents.map((item) => {
    if (item.incidentId === survivor.incidentId) return updatedSurvivor;
    if (item.incidentId === duplicate.incidentId) return updatedDuplicate;
    return item;
  });

  // Record confirmed duplicate_of relationship if not already present.
  const relAlreadyExists = relationships.some(
    (r) =>
      r.type === 'duplicate_of' &&
      r.sourceIncidentId === duplicate.incidentId &&
      r.targetIncidentId === survivor.incidentId,
  );
  const nextRelationships = relAlreadyExists
    ? [...relationships]
    : addIncidentRelationship(relationships, nextIncidents, {
        relationshipId: `rel-dup-${request.decisionId}`,
        sourceIncidentId: duplicate.incidentId,
        targetIncidentId: survivor.incidentId,
        type: 'duplicate_of',
        createdAtUtc: decidedAtIso,
        createdBy: request.authorizedBy,
        authorizerRole: request.authorizerRole,
        rationale: request.reason,
        confirmed: true,
        authorizedCausalRoles: authorizedRoles,
      });

  const decision: ConsolidationDecision = {
    decisionId: request.decisionId,
    survivorIncidentId: survivor.incidentId,
    consolidatedIncidentId: duplicate.incidentId,
    authorizedBy: request.authorizedBy,
    authorizerRole: request.authorizerRole,
    decidedAtUtc: decidedAtIso,
    reason: request.reason,
    reconciledSeverity,
    reconciledStatus,
    reconciledOwner,
    combinedSignalRefs,
    combinedAffectedServices,
    conflicts,
  };

  return {
    survivor: updatedSurvivor,
    consolidatedRecord: updatedDuplicate,
    incidents: nextIncidents,
    relationships: nextRelationships,
    decision,
  };
}