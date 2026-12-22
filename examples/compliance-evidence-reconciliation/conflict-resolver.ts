import {
  ConflictRecord,
  ConsistencyFinding,
  EvidenceRecord,
  ManualResolutionChoice,
  ManualResolutionDecision,
  SourcePrecedencePolicy,
} from './types';

export class ConflictResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictResolutionError';
  }
}

export function groupConflicts(findings: ConsistencyFinding[]): ConflictRecord[] {
  const conflicts: ConflictRecord[] = [];
  const byKey = new Map<string, ConflictRecord>();

  for (const finding of findings) {
    if (finding.classification !== 'inconsistent') {
      continue;
    }
    const key = `${finding.matchId}|${finding.field}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.findingIds.push(finding.findingId);
      existing.affectedEvidenceIds = Array.from(
        new Set([...existing.affectedEvidenceIds, ...finding.affectedEvidenceIds]),
      ).sort();
      for (const value of finding.observedValues) {
        if (!existing.sourceValues.some((v) => v.evidenceId === value.evidenceId)) {
          existing.sourceValues.push(value);
        }
      }
      existing.explanation = `${existing.explanation} | ${finding.explanation}`;
      existing.recommendedActions = Array.from(
        new Set([...existing.recommendedActions, ...finding.recommendedActions]),
      );
      continue;
    }
    const conflict: ConflictRecord = {
      conflictId: `conflict-${String(conflicts.length + 1).padStart(3, '0')}`,
      findingIds: [finding.findingId],
      matchId: finding.matchId,
      ruleId: finding.ruleId,
      field: finding.field,
      affectedEvidenceIds: [...finding.affectedEvidenceIds],
      sourceValues: [...finding.observedValues],
      explanation: finding.explanation,
      status: 'open',
      resolutionHistory: [],
      recommendedActions: [...finding.recommendedActions],
    };
    conflicts.push(conflict);
    byKey.set(key, conflict);
  }

  return conflicts;
}

export function applySourcePrecedence(
  conflicts: ConflictRecord[],
  policy: SourcePrecedencePolicy,
  asOf: string,
): ConflictRecord[] {
  if (policy.sourceOrder.length === 0 || !policy.justification.trim() || !policy.approvedBy.trim()) {
    throw new ConflictResolutionError(
      'Source precedence requires an ordered source list, explicit justification, and approver',
    );
  }

  return conflicts.map((conflict) => {
    if (conflict.status === 'resolved') {
      return conflict;
    }
    const selected = policy.sourceOrder
      .map((sourceId) =>
        conflict.sourceValues.find(
          (value) => value.presence === 'present' && value.sourceSystem === sourceId,
        ),
      )
      .find((value) => value !== undefined);
    if (!selected) {
      return conflict;
    }
    const decision: ManualResolutionDecision = {
      decisionId: `${conflict.conflictId}-decision-${conflict.resolutionHistory.length + 1}`,
      choice: 'accept_source',
      decidedBy: policy.approvedBy,
      reason: `Explicit source precedence policy: ${policy.justification}`,
      decidedAt: asOf,
      authoritativeSourceId: selected.sourceSystem,
      justificationReference: `precedence-approved-by:${policy.approvedBy}@${policy.approvedAt}`,
    };
    return {
      ...conflict,
      status: 'resolved',
      resolutionHistory: [...conflict.resolutionHistory, decision],
    };
  });
}

export interface ManualResolutionInput {
  decisionId?: string;
  choice: ManualResolutionChoice;
  decidedBy: string;
  reason: string;
  decidedAt: string;
  authoritativeSourceId?: string;
  resolvedValue?: unknown;
  justificationReference?: string;
}

export function resolveConflictManually(
  conflict: ConflictRecord,
  input: ManualResolutionInput,
): ConflictRecord {
  if (!input.decidedBy.trim() || !input.reason.trim()) {
    throw new ConflictResolutionError('Manual resolution requires decidedBy and a reason');
  }
  if (
    (input.choice === 'accept_source' && !input.authoritativeSourceId) ||
    (input.choice === 'accept_value' && input.resolvedValue === undefined)
  ) {
    throw new ConflictResolutionError(
      `${input.choice} requires ${input.choice === 'accept_source' ? 'authoritativeSourceId' : 'resolvedValue'}`,
    );
  }
  if (input.choice === 'accept_source') {
    const exists = conflict.sourceValues.some(
      (v) => v.sourceSystem === input.authoritativeSourceId && v.presence === 'present',
    );
    if (!exists) {
      throw new ConflictResolutionError(
        `Source ${input.authoritativeSourceId} has no present value for conflict ${conflict.conflictId}`,
      );
    }
  }

  const decision: ManualResolutionDecision = {
    decisionId:
      input.decisionId ?? `${conflict.conflictId}-decision-${conflict.resolutionHistory.length + 1}`,
    choice: input.choice,
    decidedBy: input.decidedBy,
    reason: input.reason,
    decidedAt: input.decidedAt,
    authoritativeSourceId: input.authoritativeSourceId,
    resolvedValue: input.resolvedValue,
    justificationReference: input.justificationReference,
  };

  return {
    ...conflict,
    status:
      input.choice === 'accept_source' || input.choice === 'accept_value' ? 'resolved' : 'open',
    resolutionHistory: [...conflict.resolutionHistory, decision],
  };
}

export function annotateConflictRefs(
  records: EvidenceRecord[],
  conflicts: ConflictRecord[],
): EvidenceRecord[] {
  const refs = new Map<string, string[]>();
  for (const conflict of conflicts) {
    for (const evidenceId of conflict.affectedEvidenceIds) {
      const list = refs.get(evidenceId) ?? [];
      list.push(conflict.conflictId);
      refs.set(evidenceId, list);
    }
  }
  return records.map((record) => ({
    ...record,
    conflictRefs: Array.from(new Set(refs.get(record.evidenceId) ?? [])).sort(),
  }));
}

export function summarizeConflicts(conflicts: ConflictRecord[]): {
  resolvedConflictIds: string[];
  unresolvedConflictIds: string[];
} {
  return {
    resolvedConflictIds: conflicts.filter((c) => c.status === 'resolved').map((c) => c.conflictId),
    unresolvedConflictIds: conflicts.filter((c) => c.status === 'open').map((c) => c.conflictId),
  };
}
