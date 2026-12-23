/**
 * Enforces valid incident lifecycle state transitions, preserves full
 * state-change history, and detects conflicting statuses across consolidated
 * or related incident pairs (ISSUE-555).
 */
import {
  IncidentRecord,
  IncidentRelationship,
  IncidentStatus,
  IncidentStatusConflict,
  parseIncidentTimestampMs,
} from './incident-types';

export class InvalidLifecycleTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidLifecycleTransitionError';
  }
}

export const ALLOWED_LIFECYCLE_TRANSITIONS: Readonly<Record<IncidentStatus, readonly IncidentStatus[]>> = {
  open: ['acknowledged', 'investigating'],
  acknowledged: ['investigating', 'resolved'],
  investigating: ['acknowledged', 'resolved'],
  resolved: ['closed', 'investigating'],
  closed: [],
};

const ACTIVE_STATUSES = new Set<IncidentStatus>(['open', 'acknowledged', 'investigating']);
const TERMINAL_STATUSES = new Set<IncidentStatus>(['resolved', 'closed']);

export function canTransitionIncidentStatus(
  from: IncidentStatus,
  to: IncidentStatus,
): boolean {
  return ALLOWED_LIFECYCLE_TRANSITIONS[from].includes(to);
}

/** Transitions an incident status immutably while appending to history. */
export function transitionIncidentStatus(
  incident: IncidentRecord,
  nextStatus: IncidentStatus,
  actor: string,
  timestampUtc: string,
  reason: string,
): IncidentRecord {
  if (!actor?.trim() || !reason?.trim()) {
    throw new InvalidLifecycleTransitionError(
      'Lifecycle transition requires non-empty actor and reason.',
    );
  }
  parseIncidentTimestampMs(timestampUtc);

  if (!canTransitionIncidentStatus(incident.status, nextStatus)) {
    throw new InvalidLifecycleTransitionError(
      `Invalid lifecycle transition for "${incident.incidentId}": "${incident.status}" -> "${nextStatus}".`,
    );
  }

  return {
    ...incident,
    status: nextStatus,
    history: [
      ...incident.history,
      {
        entryId: `hist-${incident.incidentId}-${String(incident.history.length + 1).padStart(3, '0')}`,
        incidentId: incident.incidentId,
        timestampUtc: new Date(parseIncidentTimestampMs(timestampUtc)).toISOString(),
        actor,
        action: 'status_changed',
        fromStatus: incident.status,
        toStatus: nextStatus,
        detail: reason,
      },
    ],
  };
}

/** Detects conflicting status states across consolidated and linked incidents. */
export function detectIncidentStatusConflicts(
  incidents: readonly IncidentRecord[],
  relationships: readonly IncidentRelationship[],
): IncidentStatusConflict[] {
  const byId = new Map(incidents.map((i) => [i.incidentId, i]));
  const conflicts: IncidentStatusConflict[] = [];
  let seq = 1;

  for (const inc of [...incidents].sort((a, b) => a.incidentId.localeCompare(b.incidentId))) {
    if (!inc.consolidatedIntoIncidentId) continue;
    const survivor = byId.get(inc.consolidatedIntoIncidentId);
    if (!survivor) continue;

    if (
      (ACTIVE_STATUSES.has(inc.status) && TERMINAL_STATUSES.has(survivor.status)) ||
      (TERMINAL_STATUSES.has(inc.status) && ACTIVE_STATUSES.has(survivor.status))
    ) {
      conflicts.push({
        conflictId: `st-cnf-${String(seq++).padStart(3, '0')}`,
        kind: 'consolidated_status_divergence',
        incidentIds: [survivor.incidentId, inc.incidentId],
        statuses: [survivor.status, inc.status],
        detail:
          `Survivor "${survivor.incidentId}" is "${survivor.status}" while consolidated record ` +
          `"${inc.incidentId}" preserved original status "${inc.status}".`,
        recommendedAction:
          'Confirm intended consolidated lifecycle state and record an explicit status review note.',
      });
    }
  }

  for (const rel of relationships) {
    const src = byId.get(rel.sourceIncidentId);
    const tgt = byId.get(rel.targetIncidentId);
    if (!src || !tgt) continue;

    if (rel.type === 'duplicate_of' && src.consolidatedIntoIncidentId !== tgt.incidentId) {
      if (
        (ACTIVE_STATUSES.has(src.status) && TERMINAL_STATUSES.has(tgt.status)) ||
        (TERMINAL_STATUSES.has(src.status) && ACTIVE_STATUSES.has(tgt.status))
      ) {
        conflicts.push({
          conflictId: `st-cnf-${String(seq++).padStart(3, '0')}`,
          kind: 'duplicate_status_divergence',
          incidentIds: [src.incidentId, tgt.incidentId],
          statuses: [src.status, tgt.incidentId ? tgt.status : src.status],
          detail:
            `Linked duplicate_of incidents "${src.incidentId}" (${src.status}) and ` +
            `"${tgt.incidentId}" (${tgt.status}) have divergent lifecycle states.`,
          recommendedAction: 'Synchronize or consolidate the linked duplicate records.',
        });
      }
    }

    if (rel.type === 'caused_by' && src.status === 'closed' && ACTIVE_STATUSES.has(tgt.status)) {
      conflicts.push({
        conflictId: `st-cnf-${String(seq++).padStart(3, '0')}`,
        kind: 'causal_order_conflict',
        incidentIds: [src.incidentId, tgt.incidentId],
        statuses: [src.status, tgt.status],
        detail:
          `Effect incident "${src.incidentId}" is closed while its recorded cause "${tgt.incidentId}" remains "${tgt.status}".`,
        recommendedAction: 'Verify causal incident resolution before keeping downstream incident closed.',
      });
    }
  }

  return conflicts;
}