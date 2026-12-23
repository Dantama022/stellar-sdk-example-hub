/**
 * ISSUE-541: Cross-decision correlation.
 */
import {
  AuditDataset,
  CorrelationResult,
  ComplianceDecisionReference,
  buildCorrelation,
  decisionEventIds,
  normalizeAccount,
  normalizeHash,
} from './audit-correlation';

export interface CorrelationOptions {
  includeRelationships?: Array<CorrelationResult['relationship']>;
}

function include(
  opts: CorrelationOptions | undefined,
  rel: CorrelationResult['relationship'],
): boolean {
  return !opts?.includeRelationships || opts.includeRelationships.includes(rel);
}

export function correlateDecisions(
  dataset: AuditDataset,
  options?: CorrelationOptions,
): CorrelationResult[] {
  const results: CorrelationResult[] = [];
  const decisions = [...dataset.decisions].sort((a, b) => a.decisionId.localeCompare(b.decisionId));

  for (let i = 0; i < decisions.length; i++) {
    for (let j = i + 1; j < decisions.length; j++) {
      const a = decisions[i];
      const b = decisions[j];
      results.push(...correlatePair(dataset, a, b, options));
    }
  }
  return dedupe(results);
}

function correlatePair(
  dataset: AuditDataset,
  a: ComplianceDecisionReference,
  b: ComplianceDecisionReference,
  options?: CorrelationOptions,
): CorrelationResult[] {
  const out: CorrelationResult[] = [];
  const sourceEvents = [...decisionEventIds(dataset, a.decisionId), ...decisionEventIds(dataset, b.decisionId)];

  if (include(options, 'shared_transaction')) {
    const aHashes = txHashes(a);
    const bHashes = txHashes(b);
    for (const h of intersect(aHashes, bHashes)) {
      out.push(buildCorrelation('shared_transaction', a.decisionId, b.decisionId,
        [{ field: 'transactionHash', value: h, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'shared_account')) {
    for (const acct of intersect(a.accounts.map((x) => normalizeAccount(x.publicKey)), b.accounts.map((x) => normalizeAccount(x.publicKey)))) {
      out.push(buildCorrelation('shared_account', a.decisionId, b.decisionId,
        [{ field: 'account', value: acct, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'shared_asset')) {
    for (const asset of intersect(a.assets.map(assetId), b.assets.map(assetId))) {
      out.push(buildCorrelation('shared_asset', a.decisionId, b.decisionId,
        [{ field: 'asset', value: asset, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'shared_evidence')) {
    for (const ev of intersect(a.evidence.map((e) => e.evidenceId), b.evidence.map((e) => e.evidenceId))) {
      out.push(buildCorrelation('shared_evidence', a.decisionId, b.decisionId,
        [{ field: 'evidenceId', value: ev, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'shared_policy_version')) {
    if (a.policy && b.policy && a.policy.policyId === b.policy.policyId && a.policy.policyVersion === b.policy.policyVersion) {
      out.push(buildCorrelation('shared_policy_version', a.decisionId, b.decisionId,
        [{ field: 'policyVersion', value: `${a.policy.policyId}@${a.policy.policyVersion}`, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'shared_reviewer')) {
    const aReviewers = new Set([...a.reviewers.map((r) => r.reviewerId), ...a.approvals.map((p) => p.reviewerId)]);
    const bReviewers = new Set([...b.reviewers.map((r) => r.reviewerId), ...b.approvals.map((p) => p.reviewerId)]);
    for (const r of intersect([...aReviewers], [...bReviewers])) {
      out.push(buildCorrelation('shared_reviewer', a.decisionId, b.decisionId,
        [{ field: 'reviewerId', value: r, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'related_appeal')) {
    if (a.appealId && b.appealId && a.appealId === b.appealId) {
      out.push(buildCorrelation('related_appeal', a.decisionId, b.decisionId,
        [{ field: 'appealId', value: a.appealId, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  if (include(options, 'related_remediation')) {
    if (a.remediationId && b.remediationId && a.remediationId === b.remediationId) {
      out.push(buildCorrelation('related_remediation', a.decisionId, b.decisionId,
        [{ field: 'remediationId', value: a.remediationId, matchType: 'exact_identifier' }], sourceEvents));
    }
  }

  return out;
}

function txHashes(d: ComplianceDecisionReference): string[] {
  const out: string[] = [];
  if (d.transaction?.transactionHash) out.push(normalizeHash(d.transaction.transactionHash));
  return out;
}

function assetId(a: { code: string; issuer?: string; network?: string }): string {
  return `${a.network ?? ''}|${a.code}|${a.issuer ?? ''}`;
}

function intersect(a: string[], b: string[]): string[] {
  const bSet = new Set(b);
  return Array.from(new Set(a.filter((x) => bSet.has(x)))).sort();
}

function dedupe(results: CorrelationResult[]): CorrelationResult[] {
  const seen = new Set<string>();
  const out: CorrelationResult[] = [];
  for (const r of results) {
    const key = `${r.relationship}|${r.sourceDecisionId}|${r.targetDecisionId}|${r.matches.map((m) => `${m.field}:${m.value}`).join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}
