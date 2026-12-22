/**
 * Non-mutating retention policy simulation and audit trail (ISSUE-520).
 *
 * The simulator accepts an evidence record and candidate policies, evaluates all
 * matches, detects conflicts, resolves them with configured rules, and returns a
 * read-only assessment plus audit events. Stored evidence and policy records are
 * never modified; simulation input is cloned defensively.
 */
import { RetentionConflict, detectPolicyConflicts } from './retention-policy-conflicts';
import {
  ResolutionRuleSet,
  RetentionResolution,
  resolveRetentionRequirements,
} from './retention-conflict-resolution';
import {
  PolicyMatch,
  findDuplicatePolicies,
  matchPolicies,
} from './retention-policy-matching';
import { EvidenceRecord, RetentionPolicy } from './types';

export interface AuditEvent {
  eventId: string;
  timestamp: string;
  kind:
    | 'evaluation_requested'
    | 'policies_matched'
    | 'conflicts_detected'
    | 'resolution_decided'
    | 'unresolved_conflict_reported';
  evidenceId: string;
  policyRefs: string[];
  detail: string;
}

export interface SimulationResult {
  evidenceId: string;
  matchedPolicies: PolicyMatch[];
  conflicts: RetentionConflict[];
  resolution: RetentionResolution;
  auditEvents: AuditEvent[];
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

let auditSequence = 0;

function emit(
  kind: AuditEvent['kind'],
  timestamp: string,
  evidenceId: string,
  policyRefs: string[],
  detail: string,
): AuditEvent {
  auditSequence += 1;
  return {
    eventId: `${evidenceId}-${kind}-${String(auditSequence).padStart(3, '0')}`,
    timestamp,
    kind,
    evidenceId,
    policyRefs,
    detail,
  };
}

function resetAuditSequence(): void {
  auditSequence = 0;
}

/**
 * Simulates retention evaluation for one evidence record against candidate
 * policies without modifying any input record. Returns matches, conflicts, a
 * resolution decision with an explanation, and a full audit event trail.
 */
export function simulateRetentionEvaluation(
  evidenceInput: EvidenceRecord,
  policiesInput: RetentionPolicy[],
  options: {
    ruleSet?: ResolutionRuleSet;
    timestamp: string;
  },
): SimulationResult {
  const evidence = clone(evidenceInput);
  const policies = clone(policiesInput);

  // Deterministic runs: audit identifiers depend only on the inputs.
  resetAuditSequence();

  const auditEvents: AuditEvent[] = [];
  auditEvents.push(
    emit(
      'evaluation_requested',
      options.timestamp,
      evidence.evidenceId,
      [],
      `Simulation requested for evidence ${evidence.evidenceId} against ${policies.length} candidate policies.`,
    ),
  );

  const duplicates = findDuplicatePolicies(policies);
  if (duplicates.length > 0) {
    auditEvents.push(
      emit(
        'unresolved_conflict_reported',
        options.timestamp,
        evidence.evidenceId,
        duplicates.map((d) => `${d.policyId}@${d.policyVersion}`),
        `Duplicate policy identifiers detected: ${duplicates
          .map((d) => `${d.policyId}@${d.policyVersion}`)
          .join(', ')}.`,
      ),
    );
  }

  const { matches, invalidPolicies } = matchPolicies(evidence, policies);
  if (invalidPolicies.length > 0) {
    auditEvents.push(
      emit(
        'unresolved_conflict_reported',
        options.timestamp,
        evidence.evidenceId,
        invalidPolicies.map((p) => `${p.policyId}@${p.policyVersion}`),
        `Invalid policies excluded from evaluation: ${invalidPolicies
          .map((p) => `${p.policyId}@${p.policyVersion}`)
          .join(', ')}.`,
      ),
    );
  }

  auditEvents.push(
    emit(
      'policies_matched',
      options.timestamp,
      evidence.evidenceId,
      matches.map((m) => `${m.policy.policyId}@${m.policy.policyVersion}`),
      matches
        .map(
          (m) =>
            `${m.policy.policyId}@${m.policy.policyVersion} applies because: ${m.reasons.join('; ')}`,
        )
        .join(' | ') || 'No policies matched.',
    ),
  );

  const conflicts = detectPolicyConflicts(evidence, matches);
  if (conflicts.length > 0) {
    auditEvents.push(
      emit(
        'conflicts_detected',
        options.timestamp,
        evidence.evidenceId,
        Array.from(new Set(conflicts.flatMap((c) => c.policyRefs))),
        conflicts.map((c) => `${c.conflictKind}: ${c.explanation}`).join(' | '),
      ),
    );
  }

  const resolution = resolveRetentionRequirements(
    evidence,
    matches,
    conflicts,
    options.ruleSet,
    options.timestamp,
  );
  auditEvents.push(
    emit(
      resolution.unresolvedConflictKinds.length > 0
        ? 'unresolved_conflict_reported'
        : 'resolution_decided',
      options.timestamp,
      evidence.evidenceId,
      resolution.allApplicablePolicyRefs,
      resolution.explanation,
    ),
  );

  return { evidenceId: evidence.evidenceId, matchedPolicies: matches, conflicts, resolution, auditEvents };
}

export interface RetentionJsonReport {
  evidenceId: string;
  transactionHash: string | null;
  network: string;
  applicablePolicies: Array<{ policyId: string; policyVersion: string; reasons: string[] }>;
  conflicts: Array<{
    conflictKind: string;
    policyRefs: string[];
    explanation: string;
    unresolved: boolean;
  }>;
  resolution: {
    governingPolicyRef: string | null;
    retentionDays: number | null;
    deletionPermitted: boolean;
    explanation: string;
    unresolvedConflictKinds: string[];
  };
  auditEventIds: string[];
}

/** Builds the JSON report describing an evaluation outcome for export. */
export function buildRetentionJsonReport(
  evidence: EvidenceRecord,
  simulation: SimulationResult,
): RetentionJsonReport {
  return {
    evidenceId: evidence.evidenceId,
    transactionHash: evidence.reference.transactionHash ?? null,
    network: evidence.reference.network,
    applicablePolicies: simulation.matchedPolicies.map((m) => ({
      policyId: m.policy.policyId,
      policyVersion: m.policy.policyVersion,
      reasons: m.reasons,
    })),
    conflicts: simulation.conflicts.map((c) => ({
      conflictKind: c.conflictKind,
      policyRefs: c.policyRefs,
      explanation: c.explanation,
      unresolved: c.unresolved,
    })),
    resolution: {
      governingPolicyRef: simulation.resolution.allApplicablePolicyRefs.length
        ? simulation.resolution.governingPolicy
          ? `${simulation.resolution.governingPolicy.policyId}@${simulation.resolution.governingPolicy.policyVersion}`
          : null
        : null,
      retentionDays: simulation.resolution.retentionDays,
      deletionPermitted: simulation.resolution.deletionPermitted,
      explanation: simulation.resolution.explanation,
      unresolvedConflictKinds: simulation.resolution.unresolvedConflictKinds,
    },
    auditEventIds: simulation.auditEvents.map((e) => e.eventId),
  };
}
