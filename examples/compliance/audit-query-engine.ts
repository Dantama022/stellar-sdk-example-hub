/**
 * Structured Audit Trail Query Engine (ISSUE-541).
 *
 * Strictly separated from cross-decision correlation logic. Supports filtering
 * by decision ID, Stellar transaction hash, account public key, asset, evidence
 * reference, policy version, reviewer ID, event type, decision state, and time
 * range, with documented AND/OR/NOT boolean combination semantics.
 */

import { Asset } from '@stellar/stellar-sdk';
import {
  AuditDecisionState,
  AuditEventType,
  AuditEvidenceReference,
  AuditRecordValidationWarning,
  canonicalEvidenceRef,
  canonicalizeAsset,
  canonicalPolicyVersion,
  ComplianceAuditEvent,
  DecisionAuditSummary,
  inferDecisionOutcome,
  PolicyVersionReference,
  ReviewerApprovalReference,
  sortAuditEvents,
  StellarAccountReference,
  StellarAssetReference,
  StellarTransactionReference,
  validateAuditEvents,
} from './audit-correlation';

export interface AuditTimeRangeFilter {
  /** ISO-8601 start timestamp. */
  from?: string;
  /** ISO-8601 end timestamp. */
  to?: string;
  /** Whether boundary timestamps match. Defaults to true (inclusive). */
  inclusive?: boolean;
}

/**
 * Flat filter criteria across all supported audit dimensions.
 *
 * Combination semantics:
 * - Multi-value fields (e.g., `decisionIds`, `eventTypes`) use OR (set membership)
 *   within that single field.
 * - Across different populated fields, `combinator: 'AND'` (default) requires
 *   EVERY populated field to match; `combinator: 'OR'` requires AT LEAST ONE
 *   populated field to match.
 */
export interface AuditFilterCriteria {
  decisionId?: string;
  decisionIds?: string[];
  transactionHash?: string;
  transactionHashes?: string[];
  accountPublicKey?: string;
  accountPublicKeys?: string[];
  assetId?: string | Asset;
  assetIds?: Array<string | Asset>;
  assetCode?: string;
  evidenceId?: string;
  evidenceIds?: string[];
  evidenceRevisionId?: string;
  policyId?: string;
  /** Matches exact `policyId@version` OR exact `version` string. */
  policyVersion?: string;
  policyVersions?: string[];
  reviewerId?: string;
  reviewerIds?: string[];
  eventType?: AuditEventType;
  eventTypes?: AuditEventType[];
  decisionState?: AuditDecisionState;
  decisionStates?: AuditDecisionState[];
  appealId?: string;
  remediationId?: string;
  timeRange?: AuditTimeRangeFilter;
  /** How populated fields inside this criteria object are combined. Default: 'AND'. */
  combinator?: 'AND' | 'OR';
}

export type AuditQueryExpression =
  | {
      operator: 'AND' | 'OR';
      conditions: Array<AuditFilterCriteria | AuditQueryExpression>;
    }
  | {
      operator: 'NOT';
      condition: AuditFilterCriteria | AuditQueryExpression;
    };

export type AuditQueryInput = AuditFilterCriteria | AuditQueryExpression;

export interface AuditQueryOptions {
  /**
   * When true, malformed records are included in the scan if possible (still
   * excluding secret-bearing events). Defaults to false (only valid events).
   */
  includeMalformed?: boolean;
}

export interface AuditQueryResult {
  query: AuditQueryInput;
  semanticsDescription: string;
  matchingEvents: ComplianceAuditEvent[];
  matchingDecisionIds: string[];
  decisionSummaries: DecisionAuditSummary[];
  totalScanned: number;
  warnings: AuditRecordValidationWarning[];
}

function isQueryExpression(input: AuditQueryInput): input is AuditQueryExpression {
  return (
    'operator' in input &&
    (input.operator === 'AND' || input.operator === 'OR' || input.operator === 'NOT')
  );
}

function collectStrings(single?: string, list?: readonly string[]): string[] {
  const values: string[] = [];
  if (single !== undefined) values.push(single.trim());
  for (const item of list ?? []) {
    values.push(item.trim());
  }
  return values.filter((v) => v.length > 0);
}

function collectAssetIds(single?: string | Asset, list?: ReadonlyArray<string | Asset>): string[] {
  const values: string[] = [];
  if (single !== undefined) values.push(canonicalizeAsset(single).assetId);
  for (const item of list ?? []) {
    values.push(canonicalizeAsset(item).assetId);
  }
  return values.filter((v) => v.length > 0);
}

function validateQueryTimeRanges(
  query: AuditQueryInput,
  warnings: AuditRecordValidationWarning[],
): void {
  if (isQueryExpression(query)) {
    if (query.operator === 'NOT') {
      validateQueryTimeRanges(query.condition, warnings);
    } else {
      for (const child of query.conditions) {
        validateQueryTimeRanges(child, warnings);
      }
    }
    return;
  }

  const tr = query.timeRange;
  if (!tr) return;

  const fromMs = tr.from !== undefined ? Date.parse(tr.from) : undefined;
  const toMs = tr.to !== undefined ? Date.parse(tr.to) : undefined;
  if (tr.from !== undefined && Number.isNaN(fromMs)) {
    warnings.push({
      code: 'invalid_query_parameter',
      severity: 'error',
      field: 'timeRange.from',
      message: `Invalid timeRange.from timestamp: "${tr.from}".`,
    });
  }
  if (tr.to !== undefined && Number.isNaN(toMs)) {
    warnings.push({
      code: 'invalid_query_parameter',
      severity: 'error',
      field: 'timeRange.to',
      message: `Invalid timeRange.to timestamp: "${tr.to}".`,
    });
  }
  if (
    fromMs !== undefined &&
    toMs !== undefined &&
    !Number.isNaN(fromMs) &&
    !Number.isNaN(toMs) &&
    fromMs > toMs
  ) {
    warnings.push({
      code: 'invalid_query_parameter',
      severity: 'warning',
      field: 'timeRange',
      message: `timeRange.from (${tr.from}) is later than timeRange.to (${tr.to}); no events can match.`,
    });
  }
}

function evaluateCriteria(event: ComplianceAuditEvent, criteria: AuditFilterCriteria): boolean {
  const checks: boolean[] = [];

  const decisionIds = collectStrings(criteria.decisionId, criteria.decisionIds);
  if (decisionIds.length > 0) {
    checks.push(decisionIds.includes(event.decisionId));
  }

  const txHashes = collectStrings(criteria.transactionHash, criteria.transactionHashes).map((h) =>
    h.toLowerCase(),
  );
  if (txHashes.length > 0) {
    const eventHash = event.transaction?.transactionHash?.toLowerCase();
    checks.push(eventHash !== undefined && txHashes.includes(eventHash));
  }

  const accountKeys = collectStrings(criteria.accountPublicKey, criteria.accountPublicKeys);
  if (accountKeys.length > 0) {
    const eventKeys = (event.accounts ?? []).map((a) => a.publicKey);
    checks.push(eventKeys.some((k) => accountKeys.includes(k)));
  }

  const assetIds = collectAssetIds(criteria.assetId, criteria.assetIds);
  if (assetIds.length > 0) {
    const eventAssetIds = (event.assets ?? []).map((a) => canonicalizeAsset(a).assetId);
    checks.push(eventAssetIds.some((id) => assetIds.includes(id)));
  }

  if (criteria.assetCode !== undefined && criteria.assetCode.trim().length > 0) {
    const targetCode = criteria.assetCode.trim().toUpperCase();
    const eventCodes = (event.assets ?? []).map((a) => canonicalizeAsset(a).code.toUpperCase());
    checks.push(eventCodes.includes(targetCode));
  }

  const evidenceIds = collectStrings(criteria.evidenceId, criteria.evidenceIds);
  if (evidenceIds.length > 0 || criteria.evidenceRevisionId !== undefined) {
    const eventEvidence = event.evidence ?? [];
    checks.push(
      eventEvidence.some((ev) => {
        const idMatches =
          evidenceIds.length === 0 ||
          evidenceIds.includes(ev.evidenceId) ||
          evidenceIds.includes(canonicalEvidenceRef(ev));
        const revMatches =
          criteria.evidenceRevisionId === undefined ||
          ev.revisionId === criteria.evidenceRevisionId;
        return idMatches && revMatches;
      }),
    );
  }

  if (criteria.policyId !== undefined && criteria.policyId.trim().length > 0) {
    checks.push(event.policy?.policyId === criteria.policyId.trim());
  }

  const policyVersions = collectStrings(criteria.policyVersion, criteria.policyVersions);
  if (policyVersions.length > 0) {
    if (!event.policy) {
      checks.push(false);
    } else {
      const canonical = canonicalPolicyVersion(event.policy);
      checks.push(
        policyVersions.includes(canonical) || policyVersions.includes(event.policy.version),
      );
    }
  }

  const reviewerIds = collectStrings(criteria.reviewerId, criteria.reviewerIds);
  if (reviewerIds.length > 0) {
    const isReviewEventType =
      event.eventType === 'evidence_review' ||
      event.eventType === 'human_approval' ||
      event.eventType === 'appeal_reconsideration' ||
      event.eventType === 'approval_recorded';
    const matchesReviewerField =
      event.reviewer !== undefined && reviewerIds.includes(event.reviewer.reviewerId);
    const matchesReviewActor = isReviewEventType && reviewerIds.includes(event.actorId);
    checks.push(matchesReviewerField || matchesReviewActor);
  }

  const eventTypes = collectStrings(criteria.eventType, criteria.eventTypes);
  if (eventTypes.length > 0) {
    checks.push(eventTypes.includes(event.eventType));
  }

  const decisionStates = collectStrings(criteria.decisionState, criteria.decisionStates);
  if (decisionStates.length > 0) {
    checks.push(decisionStates.includes(event.decisionState));
  }

  if (criteria.appealId !== undefined && criteria.appealId.trim().length > 0) {
    checks.push(event.appealId === criteria.appealId.trim());
  }

  if (criteria.remediationId !== undefined && criteria.remediationId.trim().length > 0) {
    checks.push(event.remediationId === criteria.remediationId.trim());
  }

  if (criteria.timeRange) {
    const eventTime = Date.parse(event.timestamp);
    if (Number.isNaN(eventTime)) {
      checks.push(false);
    } else {
      const inclusive = criteria.timeRange.inclusive ?? true;
      let inRange = true;
      if (criteria.timeRange.from !== undefined) {
        const fromMs = Date.parse(criteria.timeRange.from);
        if (Number.isNaN(fromMs)) {
          inRange = false;
        } else {
          inRange = inRange && (inclusive ? eventTime >= fromMs : eventTime > fromMs);
        }
      }
      if (criteria.timeRange.to !== undefined) {
        const toMs = Date.parse(criteria.timeRange.to);
        if (Number.isNaN(toMs)) {
          inRange = false;
        } else {
          inRange = inRange && (inclusive ? eventTime <= toMs : eventTime < toMs);
        }
      }
      checks.push(inRange);
    }
  }

  if (checks.length === 0) {
    return true;
  }

  const combinator = criteria.combinator ?? 'AND';
  return combinator === 'OR' ? checks.some(Boolean) : checks.every(Boolean);
}

function evaluateQuery(event: ComplianceAuditEvent, query: AuditQueryInput): boolean {
  if (!isQueryExpression(query)) {
    return evaluateCriteria(event, query);
  }

  if (query.operator === 'NOT') {
    return !evaluateQuery(event, query.condition);
  }

  if (query.conditions.length === 0) {
    return true;
  }

  if (query.operator === 'AND') {
    return query.conditions.every((cond) => evaluateQuery(event, cond));
  }

  return query.conditions.some((cond) => evaluateQuery(event, cond));
}

export function describeQuerySemantics(query: AuditQueryInput): string {
  if (!isQueryExpression(query)) {
    const activeFields = Object.entries(query)
      .filter(([key, value]) => key !== 'combinator' && value !== undefined)
      .map(([key]) => key);
    if (activeFields.length === 0) {
      return 'Unfiltered query (matches all valid audit events).';
    }
    const combinator = query.combinator ?? 'AND';
    return `${combinator}(${activeFields.join(', ')}) [multi-value fields use OR membership]`;
  }

  if (query.operator === 'NOT') {
    return `NOT(${describeQuerySemantics(query.condition)})`;
  }

  const inner = query.conditions.map((c) => describeQuerySemantics(c)).join(` ${query.operator} `);
  return `(${inner})`;
}

/**
 * Aggregates events by decisionId into deterministic summaries with
 * completeness diagnostics.
 */
export function summarizeDecisions(
  events: readonly ComplianceAuditEvent[],
): DecisionAuditSummary[] {
  const byDecision = new Map<string, ComplianceAuditEvent[]>();
  for (const event of sortAuditEvents(events)) {
    const list = byDecision.get(event.decisionId) ?? [];
    list.push(event);
    byDecision.set(event.decisionId, list);
  }

  const summaries: DecisionAuditSummary[] = [];
  for (const decisionId of [...byDecision.keys()].sort()) {
    const decisionEvents = byDecision.get(decisionId) ?? [];
    const txMap = new Map<string, StellarTransactionReference>();
    const accountMap = new Map<string, StellarAccountReference>();
    const assetMap = new Map<string, StellarAssetReference>();
    const evidenceMap = new Map<string, AuditEvidenceReference>();
    const policyMap = new Map<string, PolicyVersionReference>();
    const reviewers: ReviewerApprovalReference[] = [];
    const appealIds = new Set<string>();
    const remediationIds = new Set<string>();
    let workflowId: string | undefined;

    for (const ev of decisionEvents) {
      if (ev.transaction) {
        txMap.set(ev.transaction.transactionHash.toLowerCase(), ev.transaction);
      }
      for (const acc of ev.accounts ?? []) {
        accountMap.set(`${acc.publicKey}:${acc.role ?? ''}`, acc);
      }
      for (const asset of ev.assets ?? []) {
        const canonical = canonicalizeAsset(asset);
        assetMap.set(canonical.assetId, canonical);
      }
      for (const ref of ev.evidence ?? []) {
        evidenceMap.set(canonicalEvidenceRef(ref), ref);
      }
      if (ev.policy) {
        policyMap.set(canonicalPolicyVersion(ev.policy), ev.policy);
      }
      if (ev.reviewer) {
        reviewers.push(ev.reviewer);
      }
      if (ev.appealId) appealIds.add(ev.appealId);
      if (ev.remediationId) remediationIds.add(ev.remediationId);
      if (ev.workflowId && !workflowId) workflowId = ev.workflowId;
    }

    const latestEvent = decisionEvents[decisionEvents.length - 1];
    const earliestEvent = decisionEvents[0];
    const outcome = inferDecisionOutcome(decisionEvents);

    const missingFields: string[] = [];
    if (txMap.size === 0) missingFields.push('transaction');
    if (accountMap.size === 0) missingFields.push('accounts');
    if (policyMap.size === 0) missingFields.push('policy');
    if (reviewers.length === 0) missingFields.push('reviewer');
    if (outcome === 'unknown' || outcome === 'pending') {
      missingFields.push('final_outcome');
    }

    summaries.push({
      decision: {
        decisionId,
        state: latestEvent?.decisionState ?? null,
        outcome,
        ...(workflowId ? { workflowId } : {}),
        appealIds: [...appealIds].sort(),
        remediationIds: [...remediationIds].sort(),
      },
      eventIds: decisionEvents.map((e) => e.eventId),
      eventCount: decisionEvents.length,
      transactions: [...txMap.values()].sort((a, b) =>
        a.transactionHash.localeCompare(b.transactionHash),
      ),
      accounts: [...accountMap.values()].sort((a, b) => a.publicKey.localeCompare(b.publicKey)),
      assets: [...assetMap.values()].sort((a, b) => a.assetId.localeCompare(b.assetId)),
      evidence: [...evidenceMap.values()].sort((a, b) =>
        canonicalEvidenceRef(a).localeCompare(canonicalEvidenceRef(b)),
      ),
      policies: [...policyMap.values()].sort((a, b) =>
        canonicalPolicyVersion(a).localeCompare(canonicalPolicyVersion(b)),
      ),
      reviewers,
      earliestTimestamp: earliestEvent?.timestamp ?? null,
      latestTimestamp: latestEvent?.timestamp ?? null,
      missingFields,
      isComplete: missingFields.length === 0,
    });
  }

  return summaries;
}

/**
 * Executes a structured audit query over compliance audit events.
 */
export function queryAuditEvents(
  events: readonly ComplianceAuditEvent[],
  query: AuditQueryInput,
  options: AuditQueryOptions = {},
): AuditQueryResult {
  const validation = validateAuditEvents(events);
  const warnings = [...validation.warnings];
  validateQueryTimeRanges(query, warnings);

  const candidates = options.includeMalformed
    ? [
        ...validation.validEvents,
        ...validation.malformedEvents.filter(
          (e) =>
            !validation.warnings.some(
              (w) => w.code === 'secret_key_detected' && w.eventId === e.eventId,
            ),
        ),
      ]
    : validation.validEvents;

  const matchingEvents = sortAuditEvents(candidates.filter((event) => evaluateQuery(event, query)));
  const matchingDecisionIds = [...new Set(matchingEvents.map((e) => e.decisionId))].sort();

  // Summarize using all valid events for the matching decisions so investigators
  // see full decision context rather than only the single matched event.
  const decisionSet = new Set(matchingDecisionIds);
  const relatedDecisionEvents = candidates.filter((e) => decisionSet.has(e.decisionId));
  const decisionSummaries = summarizeDecisions(relatedDecisionEvents);

  for (const summary of decisionSummaries) {
    if (!summary.isComplete) {
      warnings.push({
        code: 'incomplete_decision_record',
        severity: 'warning',
        decisionId: summary.decision.decisionId,
        message: `Decision "${summary.decision.decisionId}" has incomplete audit information (missing: ${summary.missingFields.join(', ')}).`,
      });
    }
  }

  return {
    query,
    semanticsDescription: describeQuerySemantics(query),
    matchingEvents,
    matchingDecisionIds,
    decisionSummaries,
    totalScanned: candidates.length,
    warnings,
  };
}

export function queryByDecisionId(
  events: readonly ComplianceAuditEvent[],
  decisionId: string,
): AuditQueryResult {
  return queryAuditEvents(events, { decisionId });
}

export function queryByTransactionHash(
  events: readonly ComplianceAuditEvent[],
  transactionHash: string,
): AuditQueryResult {
  return queryAuditEvents(events, { transactionHash });
}

export function queryByAccount(
  events: readonly ComplianceAuditEvent[],
  accountPublicKey: string,
): AuditQueryResult {
  return queryAuditEvents(events, { accountPublicKey });
}

export function queryByAsset(
  events: readonly ComplianceAuditEvent[],
  asset: string | Asset,
): AuditQueryResult {
  return queryAuditEvents(events, { assetId: asset });
}

export function queryByEvidence(
  events: readonly ComplianceAuditEvent[],
  evidenceId: string,
  revisionId?: string,
): AuditQueryResult {
  return queryAuditEvents(events, {
    evidenceId,
    ...(revisionId !== undefined ? { evidenceRevisionId: revisionId } : {}),
  });
}

export function queryByPolicyVersion(
  events: readonly ComplianceAuditEvent[],
  policyVersion: string,
  policyId?: string,
): AuditQueryResult {
  return queryAuditEvents(events, {
    policyVersion,
    ...(policyId !== undefined ? { policyId } : {}),
  });
}

export function queryByReviewer(
  events: readonly ComplianceAuditEvent[],
  reviewerId: string,
): AuditQueryResult {
  return queryAuditEvents(events, { reviewerId });
}

export function queryByTimeRange(
  events: readonly ComplianceAuditEvent[],
  timeRange: AuditTimeRangeFilter,
): AuditQueryResult {
  return queryAuditEvents(events, { timeRange });
}
