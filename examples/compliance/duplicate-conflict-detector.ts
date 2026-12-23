import type { AuditDatasetInput } from './audit-validation-types';
import type { ValidationSeverity } from './audit-validation-types';

export interface ConflictIssue { recordId: string; ruleId: string; severity: ValidationSeverity; description: string; relatedRecordIds?: string[]; suggestedRemediation: string; }

export function detectDuplicatesAndConflicts(dataset: AuditDatasetInput): ConflictIssue[] {
  const issues: ConflictIssue[] = [];

  // duplicate evidence references (same evidence id in evidence records) - but legitimate reuse across decisions is not an error
  const evidenceIds = new Map<string, number>();
  for (const e of dataset.evidence ?? []) {
    evidenceIds.set(e.evidenceId, (evidenceIds.get(e.evidenceId) ?? 0) + 1);
  }
  for (const [id, count] of evidenceIds.entries()) {
    if (count > 1) issues.push({ recordId: id, ruleId: 'DUP_EVIDENCE_RECORD', severity: 'error', description: `Evidence record ${id} appears ${count} times.`, suggestedRemediation: 'Keep a single canonical evidence record per evidenceId.' });
  }

  // conflicting decision IDs already handled structurally, but detect conflicting content for same decisionId in approvals
  const approvalIds = new Map<string, number>();
  for (const a of dataset.approvals ?? []) {
    approvalIds.set(a.approvalId, (approvalIds.get(a.approvalId) ?? 0) + 1);
  }
  for (const [id, count] of approvalIds.entries()) {
    if (count > 1) issues.push({ recordId: id, ruleId: 'DUP_APPROVAL_ID', severity: 'error', description: `Approval ${id} appears ${count} times.`, suggestedRemediation: 'Ensure approval identifiers are unique.' });
  }

  // duplicate audit events by eventId handled structurally; detect same semantic event duplication
  const eventFingerprints = new Map<string, string[]>();
  for (const e of dataset.events ?? []) {
    const fp = `${e.decisionId}|${e.eventType}|${e.previousState}|${e.resultingState}|${e.timestamp}`;
    const arr = eventFingerprints.get(fp) ?? [];
    arr.push(e.eventId);
    eventFingerprints.set(fp, arr);
  }
  for (const [fp, ids] of eventFingerprints.entries()) {
    if (ids.length > 1) {
      issues.push({ recordId: ids[0], ruleId: 'DUP_EVENT_SEMANTIC', severity: 'warning', description: `Events ${ids.join(', ')} appear semantically duplicated (${fp}).`, relatedRecordIds: ids.slice(1), suggestedRemediation: 'Confirm duplicates are intentional; otherwise remove redundant events.' });
    }
  }

  // conflicting transaction metadata for same hash
  const txMeta = new Map<string, { network: string; account?: string; asset?: string; decisionId: string }>();
  for (const d of dataset.decisions ?? []) {
    const tx = d.transactionRef;
    if (!tx?.transactionHash) continue;
    const hash = tx.transactionHash.toLowerCase();
    const asset = tx.asset ? `${tx.asset.code}:${tx.asset.issuer ?? ''}` : undefined;
    const prev = txMeta.get(hash);
    if (prev) {
      if (prev.network !== tx.network) {
        issues.push({ recordId: d.decisionId, ruleId: 'CONFLICT_TX_NETWORK', severity: 'error', description: `Conflicting network metadata for transaction ${hash}: '${prev.network}' vs '${tx.network}'.`, relatedRecordIds: [prev.decisionId], suggestedRemediation: 'Correct the network context for the transaction reference.' });
      }
      if (prev.account && tx.account && prev.account !== tx.account) {
        issues.push({ recordId: d.decisionId, ruleId: 'CONFLICT_TX_ACCOUNT', severity: 'warning', description: `Conflicting account metadata for transaction ${hash}.`, relatedRecordIds: [prev.decisionId], suggestedRemediation: 'Verify which account reference is correct.' });
      }
      if (prev.asset && asset && prev.asset !== asset) {
        issues.push({ recordId: d.decisionId, ruleId: 'CONFLICT_TX_ASSET', severity: 'warning', description: `Conflicting asset metadata for transaction ${hash}.`, relatedRecordIds: [prev.decisionId], suggestedRemediation: 'Verify which asset reference is correct.' });
      }
    } else {
      txMeta.set(hash, { network: tx.network, account: tx.account, asset, decisionId: d.decisionId });
    }
  }

  // inconsistent policy version descriptions
  const policyDesc = new Map<string, string>();
  for (const p of dataset.policies ?? []) {
    const key = `${p.policyId}@${p.policyVersion}`;
    if (p.description) {
      const prev = policyDesc.get(key);
      if (prev && prev !== p.description) {
        issues.push({ recordId: key, ruleId: 'CONFLICT_POLICY_DESCRIPTION', severity: 'warning', description: `Policy ${key} has conflicting descriptions.`, suggestedRemediation: 'Keep policy version descriptions consistent and immutable.' });
      } else {
        policyDesc.set(key, p.description);
      }
    }
  }

  // contradictory timestamps (approval before decision)
  const decisionTimes = new Map((dataset.decisions ?? []).map((d) => [d.decisionId, Date.parse(d.timestamp)]));
  for (const a of dataset.approvals ?? []) {
    const dt = decisionTimes.get(a.decisionId);
    const at = Date.parse(a.timestamp);
    if (dt !== undefined && !Number.isNaN(dt) && !Number.isNaN(at) && at < dt) {
      issues.push({ recordId: a.approvalId, ruleId: 'CONFLICT_TIMESTAMP', severity: 'warning', description: `Approval ${a.approvalId} timestamp predates decision ${a.decisionId}.`, relatedRecordIds: [a.decisionId], suggestedRemediation: 'Verify timestamps for the approval and decision records.' });
    }
  }

  return issues;
}
