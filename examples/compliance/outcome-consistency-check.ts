/**
 * ISSUE-541: Inconsistent-outcome investigation.
 * Returns investigation candidates; does NOT declare violations.
 */
import { AuditDataset, ComplianceDecisionReference, normalizeHash } from './audit-correlation';

export type InconsistencyType =
  | 'similar_transaction_different_outcome'
  | 'same_evidence_conflicting_decisions'
  | 'same_policy_different_outcomes'
  | 'conflicting_approval_records';

export interface InconsistencyCandidate {
  id: string;
  type: InconsistencyType;
  decisionIds: string[];
  explanation: string;
  evidence: Record<string, string>;
  caveat: string;
}

const CAVEAT = 'Candidate only: this indicates a potential inconsistency for investigation and is not proof of wrongdoing or a compliance violation.';

export function findOutcomeInconsistencies(dataset: AuditDataset): InconsistencyCandidate[] {
  const out: InconsistencyCandidate[] = [];
  out.push(...similarTransactionDifferentOutcome(dataset.decisions));
  out.push(...sameEvidenceConflictingDecisions(dataset.decisions));
  out.push(...samePolicyDifferentOutcomes(dataset.decisions));
  out.push(...conflictingApprovals(dataset.decisions));
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function similarTransactionDifferentOutcome(decisions: ComplianceDecisionReference[]): InconsistencyCandidate[] {
  // "Similar" here is defined conservatively as same transaction hash reference.
  const byHash = new Map<string, ComplianceDecisionReference[]>();
  for (const d of decisions) {
    const h = d.transaction?.transactionHash ? normalizeHash(d.transaction.transactionHash) : null;
    if (!h) continue;
    const arr = byHash.get(h) ?? [];
    arr.push(d);
    byHash.set(h, arr);
  }
  const out: InconsistencyCandidate[] = [];
  for (const [hash, group] of [...byHash.entries()].sort()) {
    const outcomes = new Set(group.map((d) => d.outcome));
    if (outcomes.size > 1) {
      const ids = group.map((d) => d.decisionId).sort();
      out.push({
        id: `inc:tx:${hash}`,
        type: 'similar_transaction_different_outcome',
        decisionIds: ids,
        explanation: `Decisions ${ids.join(', ')} reference the same transaction hash ${hash} but have different outcomes (${[...outcomes].sort().join(', ')}).`,
        evidence: { transactionHash: hash, outcomes: [...outcomes].sort().join(',') },
        caveat: CAVEAT,
      });
    }
  }
  return out;
}

function sameEvidenceConflictingDecisions(decisions: ComplianceDecisionReference[]): InconsistencyCandidate[] {
  const byEvidence = new Map<string, ComplianceDecisionReference[]>();
  for (const d of decisions) {
    for (const e of d.evidence) {
      const arr = byEvidence.get(e.evidenceId) ?? [];
      if (!arr.find((x) => x.decisionId === d.decisionId)) arr.push(d);
      byEvidence.set(e.evidenceId, arr);
    }
  }
  const out: InconsistencyCandidate[] = [];
  for (const [evidenceId, group] of [...byEvidence.entries()].sort()) {
    const outcomes = new Set(group.map((d) => d.outcome));
    if (group.length > 1 && outcomes.size > 1) {
      const ids = group.map((d) => d.decisionId).sort();
      out.push({
        id: `inc:evidence:${evidenceId}`,
        type: 'same_evidence_conflicting_decisions',
        decisionIds: ids,
        explanation: `Decisions ${ids.join(', ')} share evidence ${evidenceId} but have different outcomes (${[...outcomes].sort().join(', ')}).`,
        evidence: { evidenceId, outcomes: [...outcomes].sort().join(',') },
        caveat: CAVEAT,
      });
    }
  }
  return out;
}

function samePolicyDifferentOutcomes(decisions: ComplianceDecisionReference[]): InconsistencyCandidate[] {
  // "Comparable conditions" is conservatively approximated as same policy + same asset set key.
  const byKey = new Map<string, ComplianceDecisionReference[]>();
  for (const d of decisions) {
    if (!d.policy) continue;
    const assetKey = d.assets.map((a) => `${a.network ?? ''}|${a.code}|${a.issuer ?? ''}`).sort().join(';') || 'no-assets';
    const key = `${d.policy.policyId}@${d.policy.policyVersion}::${assetKey}`;
    const arr = byKey.get(key) ?? [];
    arr.push(d);
    byKey.set(key, arr);
  }
  const out: InconsistencyCandidate[] = [];
  for (const [key, group] of [...byKey.entries()].sort()) {
    const outcomes = new Set(group.map((d) => d.outcome));
    if (group.length > 1 && outcomes.size > 1) {
      const ids = group.map((d) => d.decisionId).sort();
      out.push({
        id: `inc:policy:${key}`,
        type: 'same_policy_different_outcomes',
        decisionIds: ids,
        explanation: `Decisions ${ids.join(', ')} were evaluated under the same policy/context key (${key}) but have different outcomes (${[...outcomes].sort().join(', ')}).`,
        evidence: { policyContextKey: key, outcomes: [...outcomes].sort().join(',') },
        caveat: CAVEAT,
      });
    }
  }
  return out;
}

function conflictingApprovals(decisions: ComplianceDecisionReference[]): InconsistencyCandidate[] {
  const out: InconsistencyCandidate[] = [];
  for (const d of [...decisions].sort((a, b) => a.decisionId.localeCompare(b.decisionId))) {
    const byReviewer = new Map<string, Set<string>>();
    for (const ap of d.approvals) {
      const set = byReviewer.get(ap.reviewerId) ?? new Set<string>();
      set.add(ap.decision);
      byReviewer.set(ap.reviewerId, set);
    }
    const conflicts = [...byReviewer.entries()].filter(([, v]) => v.size > 1).sort(([a], [b]) => a.localeCompare(b));
    if (conflicts.length > 0) {
      out.push({
        id: `inc:approval:${d.decisionId}`,
        type: 'conflicting_approval_records',
        decisionIds: [d.decisionId],
        explanation: `Decision ${d.decisionId} has conflicting approval records from reviewer(s): ${conflicts.map(([r, v]) => `${r}=[${[...v].sort().join(',')}]`).join('; ')}.`,
        evidence: { decisionId: d.decisionId, conflicts: conflicts.map(([r, v]) => `${r}:${[...v].sort().join('|')}`).join(';') },
        caveat: CAVEAT,
      });
    }
    // also conflicting overall approval outcomes within same decision
    const overall = new Set(d.approvals.map((a) => a.decision));
    if (overall.has('approved') && overall.has('rejected')) {
      const id = `inc:approval-mixed:${d.decisionId}`;
      if (!out.find((x) => x.id === id)) {
        out.push({
          id,
          type: 'conflicting_approval_records',
          decisionIds: [d.decisionId],
          explanation: `Decision ${d.decisionId} contains both approved and rejected approval records.`,
          evidence: { decisionId: d.decisionId, outcomes: [...overall].sort().join(',') },
          caveat: CAVEAT,
        });
      }
    }
  }
  return out;
}
