/**
 * ISSUE-541: Structured audit query engine.
 */
import {
  AuditDataset,
  AuditEventRecord,
  ComplianceDecisionReference,
  normalizeAccount,
  normalizeHash,
} from './audit-correlation';

export type FilterOperator = 'AND' | 'OR';

export interface AuditQueryFilters {
  decisionId?: string;
  transactionHash?: string;
  accountPublicKey?: string;
  assetIdentifier?: string; // code or CODE:ISSUER or network|code|issuer
  evidenceReference?: string;
  policyVersion?: string;
  reviewerId?: string;
  eventType?: string;
  decisionState?: string;
  fromTimestamp?: string; // inclusive
  toTimestamp?: string; // inclusive
}

export interface AuditQuery {
  filters: AuditQueryFilters;
  operator?: FilterOperator; // default AND
}

export interface AuditQueryResult {
  operator: FilterOperator;
  matchedDecisionIds: string[];
  decisions: ComplianceDecisionReference[];
  events: AuditEventRecord[];
  appliedFilters: string[];
  warnings: string[];
}

/**
 * Filter combination semantics:
 * - AND (default): a decision matches only if every provided filter matches.
 * - OR: a decision matches if any provided filter matches.
 * Filters are evaluated against the decision and its associated events.
 * Time range applies to decision timestamp and/or event timestamps (any match counts).
 */
export function queryAuditDataset(dataset: AuditDataset, query: AuditQuery): AuditQueryResult {
  const operator: FilterOperator = query.operator ?? 'AND';
  const filters = query.filters ?? {};
  const appliedFilters = Object.entries(filters)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k]) => k);

  const warnings: string[] = [];
  if (appliedFilters.length === 0) warnings.push('No filters provided; all decisions returned.');

  const decisions = dataset.decisions.filter((d) => matchesDecision(dataset, d, filters, operator, warnings));
  const decisionIds = new Set(decisions.map((d) => d.decisionId));
  const events = dataset.events.filter((e) => decisionIds.has(e.decisionId));

  return {
    operator,
    matchedDecisionIds: decisions.map((d) => d.decisionId).sort(),
    decisions: decisions.sort((a, b) => a.decisionId.localeCompare(b.decisionId)),
    events: events.sort((a, b) => a.eventId.localeCompare(b.eventId)),
    appliedFilters,
    warnings,
  };
}

function matchesDecision(
  dataset: AuditDataset,
  decision: ComplianceDecisionReference,
  filters: AuditQueryFilters,
  operator: FilterOperator,
  warnings: string[],
): boolean {
  const checks: Array<[string, boolean]> = [];
  const evts = dataset.events.filter((e) => e.decisionId === decision.decisionId);

  if (filters.decisionId) checks.push(['decisionId', decision.decisionId === filters.decisionId]);
  if (filters.transactionHash) {
    const needle = normalizeHash(filters.transactionHash);
    const match =
      (decision.transaction && normalizeHash(decision.transaction.transactionHash) === needle) ||
      evts.some((e) => e.transaction && normalizeHash(e.transaction.transactionHash) === needle);
    checks.push(['transactionHash', match]);
  }
  if (filters.accountPublicKey) {
    const needle = normalizeAccount(filters.accountPublicKey);
    const match =
      decision.accounts.some((a) => normalizeAccount(a.publicKey) === needle) ||
      evts.some((e) => (e.accounts ?? []).some((a) => normalizeAccount(a.publicKey) === needle));
    checks.push(['accountPublicKey', match]);
  }
  if (filters.assetIdentifier) {
    const needle = filters.assetIdentifier.trim();
    const matchAsset = (code: string, issuer?: string, net?: string) => {
      const full = `${net ?? ''}|${code}|${issuer ?? ''}`;
      return code === needle || `${code}:${issuer ?? ''}` === needle || full === needle;
    };
    const match =
      decision.assets.some((a) => matchAsset(a.code, a.issuer, a.network)) ||
      evts.some((e) => (e.assets ?? []).some((a) => matchAsset(a.code, a.issuer, a.network)));
    checks.push(['assetIdentifier', match]);
  }
  if (filters.evidenceReference) {
    const needle = filters.evidenceReference.trim();
    const match =
      decision.evidence.some((e) => e.evidenceId === needle) ||
      evts.some((e) => (e.evidence ?? []).some((r) => r.evidenceId === needle));
    checks.push(['evidenceReference', match]);
  }
  if (filters.policyVersion) {
    const needle = filters.policyVersion.trim();
    const match =
      (decision.policy?.policyVersion === needle || decision.policy?.policyId === needle) ||
      evts.some((e) => e.policy?.policyVersion === needle || e.policy?.policyId === needle);
    checks.push(['policyVersion', match]);
  }
  if (filters.reviewerId) {
    const needle = filters.reviewerId.trim();
    const match =
      decision.reviewers.some((r) => r.reviewerId === needle) ||
      decision.approvals.some((a) => a.reviewerId === needle) ||
      evts.some((e) => e.actorId === needle);
    checks.push(['reviewerId', match]);
  }
  if (filters.eventType) {
    checks.push(['eventType', evts.some((e) => e.eventType === filters.eventType)]);
  }
  if (filters.decisionState) {
    checks.push(['decisionState', decision.state === filters.decisionState || decision.outcome === filters.decisionState]);
  }
  if (filters.fromTimestamp || filters.toTimestamp) {
    const from = filters.fromTimestamp ? Date.parse(filters.fromTimestamp) : Number.NEGATIVE_INFINITY;
    const to = filters.toTimestamp ? Date.parse(filters.toTimestamp) : Number.POSITIVE_INFINITY;
    if (Number.isNaN(from) || Number.isNaN(to)) {
      warnings.push(`Invalid time range filter for decision ${decision.decisionId}; time filter ignored for this decision.`);
      checks.push(['timeRange', false]);
    } else {
      const inRange = (ts: string) => {
        const t = Date.parse(ts);
        return !Number.isNaN(t) && t >= from && t <= to;
      };
      const match = inRange(decision.timestamp) || evts.some((e) => inRange(e.timestamp));
      checks.push(['timeRange', match]);
    }
  }

  if (checks.length === 0) return true;
  return operator === 'AND' ? checks.every(([, v]) => v) : checks.some(([, v]) => v);
}
