export type EvidenceChangeType =
  | "created"
  | "updated"
  | "corrected"
  | "withdrawn"
  | "superseded"
  | "expired";

export type RevalidationAction =
  | "immediate_revalidation"
  | "scheduled_revalidation"
  | "manual_review"
  | "no_action";

export type RevalidationTaskStatus =
  | "pending"
  | "scheduled"
  | "in_progress"
  | "passed"
  | "failed"
  | "overdue"
  | "cancelled"
  | "manual_review_required";

export interface EvidenceRevision {
  readonly revisionId: string;
  readonly evidenceId: string;
  readonly previousRevisionId: string | null;
  readonly changeType: EvidenceChangeType;
  readonly timestamp: string;
  readonly reason: string;
  readonly withdrawn: boolean;
  readonly supersededBy?: string;
}

export interface EvidenceChangeEvent {
  readonly eventId: string;
  readonly evidenceId: string;
  readonly changeType: EvidenceChangeType;
  readonly timestamp: string;
  readonly reason: string;
  readonly supersededBy?: string;
}

export interface VerificationRequirement {
  readonly requirementId: string;
  readonly evidenceIds: readonly string[];
  readonly findingId?: string;
}

export interface VerificationDecision {
  readonly decisionId: string;
  readonly requirementId: string;
  readonly status: "passed" | "failed";
  readonly completedAt: string;
}

export interface RevalidationTask {
  readonly taskId: string;
  readonly decisionId: string;
  readonly requirementId: string;
  readonly evidenceId: string;
  readonly revisionId: string;
  readonly action: RevalidationAction;
  readonly priority: number;
  readonly dueAt: string;
  status: RevalidationTaskStatus;
  readonly statusHistory: Array<{
    status: RevalidationTaskStatus;
    timestamp: string;
    reason: string;
  }>;
}

export type RevalidationPolicy = Record<EvidenceChangeType, RevalidationAction>;

export const DEFAULT_REVALIDATION_POLICY: RevalidationPolicy = {
  created: "no_action",
  updated: "no_action",
  corrected: "immediate_revalidation",
  withdrawn: "manual_review",
  superseded: "scheduled_revalidation",
  expired: "scheduled_revalidation",
};

export class EvidenceChangeTracker {
  private readonly revisions = new Map<string, EvidenceRevision[]>();
  private readonly seenEvents = new Set<string>();

  recordChange(event: EvidenceChangeEvent): EvidenceRevision | null {
    if (this.seenEvents.has(event.eventId)) {
      return null;
    }
    this.seenEvents.add(event.eventId);

    const history = this.revisions.get(event.evidenceId) ?? [];
    const previous = history.length > 0 ? history[history.length - 1] : null;
    const revision: EvidenceRevision = Object.freeze({
      revisionId: `${event.evidenceId}-rev-${history.length + 1}`,
      evidenceId: event.evidenceId,
      previousRevisionId: previous ? previous.revisionId : null,
      changeType: event.changeType,
      timestamp: event.timestamp,
      reason: event.reason,
      withdrawn: event.changeType === "withdrawn" || (previous?.withdrawn ?? false),
      supersededBy: event.supersededBy,
    });

    this.revisions.set(event.evidenceId, [...history, revision]);
    return revision;
  }

  getHistory(evidenceId: string): readonly EvidenceRevision[] {
    return this.revisions.get(evidenceId) ?? [];
  }
}

export function scheduleRevalidations(
  revision: EvidenceRevision,
  requirements: readonly VerificationRequirement[],
  decisions: readonly VerificationDecision[],
  policy: RevalidationPolicy = DEFAULT_REVALIDATION_POLICY,
  nowIso: string = revision.timestamp,
): RevalidationTask[] {
  const action = policy[revision.changeType];
  if (action === "no_action") {
    return [];
  }

  const affectedReqIds = new Set(
    requirements
      .filter((r) => r.evidenceIds.includes(revision.evidenceId))
      .map((r) => r.requirementId),
  );

  const tasks: RevalidationTask[] = [];
  for (const decision of decisions) {
    if (!affectedReqIds.has(decision.requirementId)) {
      continue;
    }
    const status: RevalidationTaskStatus =
      action === "manual_review" ? "manual_review_required" : "scheduled";
    tasks.push({
      taskId: `reval-${decision.decisionId}-${revision.revisionId}`,
      decisionId: decision.decisionId,
      requirementId: decision.requirementId,
      evidenceId: revision.evidenceId,
      revisionId: revision.revisionId,
      action,
      priority: action === "immediate_revalidation" ? 1 : 2,
      dueAt: nowIso,
      status,
      statusHistory: [
        { status, timestamp: nowIso, reason: revision.reason },
      ],
    });
  }
  return tasks;
}
