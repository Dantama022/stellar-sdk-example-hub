import type { AuditDatasetInput } from './audit-validation-types';
import type { ValidationSeverity } from './audit-validation-types';

export interface ReferentialIssue { recordId: string; ruleId: string; severity: ValidationSeverity; description: string; relatedRecordIds?: string[]; suggestedRemediation: string; }

export function validateReferentialIntegrity(dataset: AuditDatasetInput): ReferentialIssue[] {
  const issues: ReferentialIssue[] = [];
  const decisionIds = new Set((dataset.decisions ?? []).map((d) => d.decisionId));
  const eventDecisionIds = new Set((dataset.events ?? []).map((e) => e.decisionId));
  const evidenceIds = new Set((dataset.evidence ?? []).map((e) => e.evidenceId));
  const policyKeys = new Set((dataset.policies ?? []).map((p) => `${p.policyId}@${p.policyVersion}`));
  const reviewerIds = new Set((dataset.reviewers ?? []).map((r) => r.reviewerId));
  const approvalIds = new Set((dataset.approvals ?? []).map((a) => a.approvalId));

  for (const d of dataset.decisions ?? []) {
    if (!eventDecisionIds.has(d.decisionId)) {
      issues.push({ recordId: d.decisionId, ruleId: 'REF_DECISION_EVENTS', severity: 'warning', description: `Decision ${d.decisionId} has no lifecycle events.`, suggestedRemediation: 'Add lifecycle events or confirm the decision record is complete.' });
    }
    for (const evId of d.evidenceRefs ?? []) {
      if (evidenceIds.size > 0 && !evidenceIds.has(evId)) {
        issues.push({ recordId: d.decisionId, ruleId: 'REF_DANGLING_EVIDENCE', severity: 'error', description: `Decision ${d.decisionId} references missing evidence ${evId}.`, relatedRecordIds: [evId], suggestedRemediation: 'Add the evidence record or remove the dangling reference.' });
      }
    }
    if (d.policyRef) {
      const key = `${d.policyRef.policyId}@${d.policyRef.policyVersion}`;
      if (policyKeys.size > 0 && !policyKeys.has(key)) {
        issues.push({ recordId: d.decisionId, ruleId: 'REF_DANGLING_POLICY', severity: 'error', description: `Decision ${d.decisionId} references missing policy ${key}.`, relatedRecordIds: [key], suggestedRemediation: 'Register the policy version or correct the reference.' });
      }
    }
    for (const rid of d.reviewerIds ?? []) {
      if (reviewerIds.size > 0 && !reviewerIds.has(rid)) {
        issues.push({ recordId: d.decisionId, ruleId: 'REF_DANGLING_REVIEWER', severity: 'warning', description: `Decision ${d.decisionId} references unknown reviewer ${rid}.`, relatedRecordIds: [rid], suggestedRemediation: 'Add the reviewer record or correct the reviewer identifier.' });
      }
    }
    for (const aid of d.approvalIds ?? []) {
      if (approvalIds.size > 0 && !approvalIds.has(aid)) {
        issues.push({ recordId: d.decisionId, ruleId: 'REF_DANGLING_APPROVAL', severity: 'error', description: `Decision ${d.decisionId} references missing approval ${aid}.`, relatedRecordIds: [aid], suggestedRemediation: 'Add the approval record or remove the dangling reference.' });
      }
    }
  }

  for (const e of dataset.events ?? []) {
    if (e.decisionId && !decisionIds.has(e.decisionId)) {
      issues.push({ recordId: e.eventId, ruleId: 'REF_EVENT_DECISION', severity: 'error', description: `Event ${e.eventId} references unknown decision ${e.decisionId}.`, relatedRecordIds: [e.decisionId], suggestedRemediation: 'Add the decision record or correct the event decisionId.' });
    }
  }

  for (const a of dataset.approvals ?? []) {
    if (!decisionIds.has(a.decisionId)) {
      issues.push({ recordId: a.approvalId, ruleId: 'REF_APPROVAL_DECISION', severity: 'error', description: `Approval ${a.approvalId} references unknown decision ${a.decisionId}.`, relatedRecordIds: [a.decisionId], suggestedRemediation: 'Correct the approval decision reference.' });
    }
    if (reviewerIds.size > 0 && !reviewerIds.has(a.reviewerId)) {
      issues.push({ recordId: a.approvalId, ruleId: 'REF_APPROVAL_REVIEWER', severity: 'error', description: `Approval ${a.approvalId} references unknown reviewer ${a.reviewerId}.`, relatedRecordIds: [a.reviewerId], suggestedRemediation: 'Add reviewer record or correct reviewerId.' });
    }
  }

  for (const ap of dataset.appeals ?? []) {
    if (!decisionIds.has(ap.decisionId)) {
      issues.push({ recordId: ap.appealId, ruleId: 'REF_APPEAL_DECISION', severity: 'error', description: `Appeal ${ap.appealId} references unknown decision ${ap.decisionId}.`, relatedRecordIds: [ap.decisionId], suggestedRemediation: 'Correct the appeal decision reference.' });
    }
  }

  // transaction reference consistency within dataset (same hash must not conflict on network)
  const txByHash = new Map<string, Set<string>>();
  for (const d of dataset.decisions ?? []) {
    if (d.transactionRef?.transactionHash) {
      const h = d.transactionRef.transactionHash.toLowerCase();
      const set = txByHash.get(h) ?? new Set<string>();
      set.add(d.transactionRef.network);
      txByHash.set(h, set);
    }
  }
  for (const [hash, networks] of txByHash.entries()) {
    if (networks.size > 1) {
      issues.push({ recordId: hash, ruleId: 'REF_TX_NETWORK_CONFLICT', severity: 'warning', description: `Transaction hash ${hash} appears with multiple networks (${[...networks].join(', ')}).`, suggestedRemediation: 'Confirm network context for each transaction reference; hashes may collide across contexts or data may be inconsistent.' });
    }
  }

  return issues;
}
