/**
 * Cross-Decision Correlation Engine (ISSUE-541).
 *
 * Identifies explicit, explainable relationships between compliance decisions
 * across shared transactions, accounts, assets, evidence, policy versions,
 * reviewers, appeals, and remediations. Distinguishes exact identifier matches
 * from weaker metadata matches using documented rules rather than arbitrary
 * risk scores.
 */

import {
  ALL_RELATIONSHIP_TYPES,
  AuditCorrelationRelationshipType,
  AuditRecordValidationWarning,
  canonicalEvidenceRef,
  canonicalizeAsset,
  canonicalPolicyVersion,
  ComplianceAuditEvent,
  CONFIDENCE_RANK,
  CORRELATION_CONFIDENCE_RULES,
  CorrelationConfidenceLevel,
  CorrelationEvidenceField,
  CorrelationMatchStrength,
  DecisionCorrelationResult,
  NON_ATTRIBUTION_NOTE,
  sortAuditEvents,
  validateAuditEvents,
} from './audit-correlation';

export interface CorrelationOptions {
  /** Restrict results to specific relationship types. Defaults to all 8 types. */
  relationshipTypes?: AuditCorrelationRelationshipType[];
  /** Restrict correlation analysis to events within this inclusive ISO date range. */
  dateRange?: {
    from?: string;
    to?: string;
  };
  /** Restrict results to correlations involving these decision IDs. */
  decisionIds?: string[];
  /** When decisionIds is set, require BOTH correlated decisions to be in the set. Default: false. */
  requireBothInTargetSet?: boolean;
  /** Minimum confidence level to include ('low' | 'medium' | 'high'). Default: 'low'. */
  minConfidence?: CorrelationConfidenceLevel;
  /**
   * Include weaker metadata matches (e.g., same asset code with differing/missing
   * issuers, or same policyId across different policy versions). Default: true.
   */
  includeWeakMetadataMatches?: boolean;
}

export interface ReviewerInvolvementSummary {
  reviewerId: string;
  decisionIds: string[];
  decisionCount: number;
  eventIds: string[];
  roles: string[];
  repeatedInvolvement: boolean;
}

export interface CrossDecisionCorrelationReport {
  correlations: DecisionCorrelationResult[];
  byRelationshipType: Record<AuditCorrelationRelationshipType, number>;
  reviewerInvolvement: ReviewerInvolvementSummary[];
  uncorrelatedDecisionIds: string[];
  warnings: AuditRecordValidationWarning[];
  rulesDocumentation: readonly string[];
}

interface IndexedDecisionEvents {
  decisionId: string;
  eventIds: Set<string>;
  timestamps: number[];
}

interface CorrelationBucket {
  relationshipType: AuditCorrelationRelationshipType;
  key: string;
  field: string;
  matchedValue: string;
  matchStrength: CorrelationMatchStrength;
  confidence: CorrelationConfidenceLevel;
  explanationPrefix: string;
  decisions: Map<string, IndexedDecisionEvents>;
}

function addToBucket(
  buckets: Map<string, CorrelationBucket>,
  bucketId: string,
  meta: Omit<CorrelationBucket, 'decisions'>,
  event: ComplianceAuditEvent,
): void {
  let bucket = buckets.get(bucketId);
  if (!bucket) {
    bucket = { ...meta, decisions: new Map() };
    buckets.set(bucketId, bucket);
  }
  let entry = bucket.decisions.get(event.decisionId);
  if (!entry) {
    entry = { decisionId: event.decisionId, eventIds: new Set(), timestamps: [] };
    bucket.decisions.set(event.decisionId, entry);
  }
  entry.eventIds.add(event.eventId);
  const ts = Date.parse(event.timestamp);
  if (!Number.isNaN(ts)) {
    entry.timestamps.push(ts);
  }
}

function inDateRange(
  event: ComplianceAuditEvent,
  dateRange?: { from?: string; to?: string },
): boolean {
  if (!dateRange) return true;
  const ts = Date.parse(event.timestamp);
  if (Number.isNaN(ts)) return false;
  if (dateRange.from !== undefined) {
    const fromMs = Date.parse(dateRange.from);
    if (Number.isNaN(fromMs) || ts < fromMs) return false;
  }
  if (dateRange.to !== undefined) {
    const toMs = Date.parse(dateRange.to);
    if (Number.isNaN(toMs) || ts > toMs) return false;
  }
  return true;
}

function buildPairCorrelations(
  buckets: Map<string, CorrelationBucket>,
  allowedTypes: Set<AuditCorrelationRelationshipType>,
  minConfidenceRank: number,
  targetDecisions: Set<string> | null,
  requireBothInTargetSet: boolean,
): DecisionCorrelationResult[] {
  const results: DecisionCorrelationResult[] = [];
  const emittedStrongerRank = new Map<string, number>();

  // Process higher-confidence buckets first so we don't emit redundant weaker
  // metadata duplicates for the exact same decision pair and entity when a
  // stronger exact or composite match already covers it.
  const orderedBuckets = [...buckets.values()].sort(
    (a, b) =>
      CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
      a.relationshipType.localeCompare(b.relationshipType) ||
      a.key.localeCompare(b.key),
  );

  for (const bucket of orderedBuckets) {
    if (!allowedTypes.has(bucket.relationshipType)) continue;
    if (CONFIDENCE_RANK[bucket.confidence] < minConfidenceRank) continue;

    const decisionIds = [...bucket.decisions.keys()].sort();
    if (decisionIds.length < 2) continue;

    for (let i = 0; i < decisionIds.length; i += 1) {
      for (let j = i + 1; j < decisionIds.length; j += 1) {
        const dA = decisionIds[i];
        const dB = decisionIds[j];

        if (targetDecisions) {
          const hasA = targetDecisions.has(dA);
          const hasB = targetDecisions.has(dB);
          if (requireBothInTargetSet ? !(hasA && hasB) : !(hasA || hasB)) {
            continue;
          }
        }

        // Suppress weaker fallback match when a stronger match for the same
        // relationshipType + base entity already exists for this decision pair.
        const baseEntityKey = `${dA}|${dB}|${bucket.relationshipType}|${bucket.key.split('@')[0].split(':')[0]}`;
        const bucketRank = CONFIDENCE_RANK[bucket.confidence];
        const existingRank = emittedStrongerRank.get(baseEntityKey) ?? 0;
        if (existingRank > bucketRank) {
          continue;
        }
        if (bucketRank > existingRank) {
          emittedStrongerRank.set(baseEntityKey, bucketRank);
        }

        const entryA = bucket.decisions.get(dA)!;
        const entryB = bucket.decisions.get(dB)!;
        const eventIdsA = [...entryA.eventIds].sort();
        const eventIdsB = [...entryB.eventIds].sort();
        const allEventIds = [...new Set([...eventIdsA, ...eventIdsB])].sort();
        const allTimestamps = [...entryA.timestamps, ...entryB.timestamps].sort((x, y) => x - y);

        const matchingField: CorrelationEvidenceField = {
          field: bucket.field,
          matchedValue: bucket.matchedValue,
          matchStrength: bucket.matchStrength,
        };

        const correlationId = `${bucket.relationshipType}:${dA}:${dB}:${bucket.matchedValue}`;
        const explanation = `${bucket.explanationPrefix} "${bucket.matchedValue}" (${bucket.matchStrength}, ${bucket.confidence} confidence) linking decisions ${dA} and ${dB}.`;

        results.push({
          correlationId,
          decisionIds: [dA, dB],
          relationshipType: bucket.relationshipType,
          confidence: bucket.confidence,
          matchStrength: bucket.matchStrength,
          matchingFields: [matchingField],
          explanation,
          nonAttributionNote: NON_ATTRIBUTION_NOTE,
          sourceEventIds: allEventIds,
          decisionEventRefs: {
            [dA]: eventIdsA,
            [dB]: eventIdsB,
          },
          observedTimeRange: {
            earliest: allTimestamps.length > 0 ? new Date(allTimestamps[0]).toISOString() : null,
            latest:
              allTimestamps.length > 0
                ? new Date(allTimestamps[allTimestamps.length - 1]).toISOString()
                : null,
          },
        });
      }
    }
  }

  return results.sort(
    (a, b) =>
      CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
      a.relationshipType.localeCompare(b.relationshipType) ||
      a.decisionIds[0].localeCompare(b.decisionIds[0]) ||
      a.decisionIds[1].localeCompare(b.decisionIds[1]) ||
      a.correlationId.localeCompare(b.correlationId),
  );
}

/**
 * Correlates compliance decisions across all supported relationship dimensions.
 */
export function correlateDecisions(
  events: readonly ComplianceAuditEvent[],
  options: CorrelationOptions = {},
): CrossDecisionCorrelationReport {
  const validation = validateAuditEvents(events);
  const warnings = [...validation.warnings];

  if (options.dateRange?.from && Number.isNaN(Date.parse(options.dateRange.from))) {
    warnings.push({
      code: 'invalid_query_parameter',
      severity: 'error',
      field: 'dateRange.from',
      message: `Invalid correlation dateRange.from timestamp: "${options.dateRange.from}".`,
    });
  }
  if (options.dateRange?.to && Number.isNaN(Date.parse(options.dateRange.to))) {
    warnings.push({
      code: 'invalid_query_parameter',
      severity: 'error',
      field: 'dateRange.to',
      message: `Invalid correlation dateRange.to timestamp: "${options.dateRange.to}".`,
    });
  }

  const filteredEvents = sortAuditEvents(
    validation.validEvents.filter((event) => inDateRange(event, options.dateRange)),
  );

  const includeWeak = options.includeWeakMetadataMatches ?? true;
  const buckets = new Map<string, CorrelationBucket>();
  const reviewerMap = new Map<
    string,
    { decisions: Set<string>; events: Set<string>; roles: Set<string> }
  >();

  for (const event of filteredEvents) {
    // 1. Shared transaction (exact identifier)
    if (event.transaction?.transactionHash) {
      const normalizedHash = event.transaction.transactionHash.trim().toLowerCase();
      addToBucket(
        buckets,
        `tx:${normalizedHash}`,
        {
          relationshipType: 'shared_transaction',
          key: normalizedHash,
          field: 'transaction.transactionHash',
          matchedValue: normalizedHash,
          matchStrength: 'exact_identifier',
          confidence: 'high',
          explanationPrefix: 'Exact Stellar transaction hash reference match on',
        },
        event,
      );
    }

    // 2. Shared account (exact Ed25519 public key reference)
    for (const account of event.accounts ?? []) {
      const publicKey = account.publicKey.trim();
      if (!publicKey) continue;
      addToBucket(
        buckets,
        `acc:${publicKey}`,
        {
          relationshipType: 'shared_account',
          key: publicKey,
          field: 'accounts.publicKey',
          matchedValue: publicKey,
          matchStrength: 'exact_identifier',
          confidence: 'high',
          explanationPrefix: 'Exact Stellar account public key reference match on',
        },
        event,
      );
    }

    // 3. Shared asset (exact CODE:ISSUER, native XLM composite, or weaker code-only metadata)
    for (const rawAsset of event.assets ?? []) {
      const asset = canonicalizeAsset(rawAsset);
      if (asset.isNative) {
        addToBucket(
          buckets,
          `asset:native`,
          {
            relationshipType: 'shared_asset',
            key: 'native',
            field: 'assets.assetId',
            matchedValue: 'native',
            matchStrength: 'composite_identifier',
            confidence: 'medium',
            explanationPrefix: 'Shared native Stellar asset (XLM) reference on',
          },
          event,
        );
      } else if (asset.issuer) {
        addToBucket(
          buckets,
          `asset:${asset.assetId}`,
          {
            relationshipType: 'shared_asset',
            key: asset.assetId,
            field: 'assets.assetId',
            matchedValue: asset.assetId,
            matchStrength: 'exact_identifier',
            confidence: 'high',
            explanationPrefix: 'Exact issued Stellar asset (CODE:ISSUER) match on',
          },
          event,
        );
        if (includeWeak) {
          addToBucket(
            buckets,
            `asset-code:${asset.code.toUpperCase()}`,
            {
              relationshipType: 'shared_asset',
              key: asset.code.toUpperCase(),
              field: 'assets.code',
              matchedValue: asset.code.toUpperCase(),
              matchStrength: 'metadata_attribute',
              confidence: 'low',
              explanationPrefix: 'Metadata-level asset code match (distinct or missing issuer) on',
            },
            event,
          );
        }
      } else if (includeWeak && asset.code) {
        addToBucket(
          buckets,
          `asset-code:${asset.code.toUpperCase()}`,
          {
            relationshipType: 'shared_asset',
            key: asset.code.toUpperCase(),
            field: 'assets.code',
            matchedValue: asset.code.toUpperCase(),
            matchStrength: 'metadata_attribute',
            confidence: 'low',
            explanationPrefix: 'Metadata-level asset code match (issuer omitted) on',
          },
          event,
        );
      }
    }

    // 4. Shared evidence (exact evidenceId@revisionId, exact contentHash, or shared evidenceId)
    for (const evRef of event.evidence ?? []) {
      const evId = evRef.evidenceId.trim();
      if (!evId) continue;

      if (evRef.revisionId?.trim()) {
        const canonical = canonicalEvidenceRef(evRef);
        addToBucket(
          buckets,
          `ev-exact:${canonical}`,
          {
            relationshipType: 'shared_evidence',
            key: canonical,
            field: 'evidence.evidenceId@revisionId',
            matchedValue: canonical,
            matchStrength: 'exact_identifier',
            confidence: 'high',
            explanationPrefix: 'Exact evidence revision reference match on',
          },
          event,
        );
      }

      addToBucket(
        buckets,
        `ev-id:${evId}`,
        {
          relationshipType: 'shared_evidence',
          key: evId,
          field: 'evidence.evidenceId',
          matchedValue: evId,
          matchStrength: 'composite_identifier',
          confidence: 'medium',
          explanationPrefix: 'Shared evidence identifier (across revisions or without revision) on',
        },
        event,
      );

      if (evRef.contentHash?.trim()) {
        const hash = evRef.contentHash.trim().toLowerCase();
        addToBucket(
          buckets,
          `ev-hash:${hash}`,
          {
            relationshipType: 'shared_evidence',
            key: hash,
            field: 'evidence.contentHash',
            matchedValue: hash,
            matchStrength: 'exact_identifier',
            confidence: 'high',
            explanationPrefix: 'Exact evidence content hash match on',
          },
          event,
        );
      }
    }

    // 5. Shared policy version (exact policyId@version, or optional weak policyId family match)
    if (event.policy?.policyId && event.policy.version) {
      const canonical = canonicalPolicyVersion(event.policy);
      addToBucket(
        buckets,
        `policy:${canonical}`,
        {
          relationshipType: 'shared_policy_version',
          key: canonical,
          field: 'policy.policyId@version',
          matchedValue: canonical,
          matchStrength: 'composite_identifier',
          confidence: 'medium',
          explanationPrefix: 'Decisions evaluated under the same policy version',
        },
        event,
      );

      if (includeWeak) {
        addToBucket(
          buckets,
          `policy-family:${event.policy.policyId.trim()}`,
          {
            relationshipType: 'shared_policy_version',
            key: event.policy.policyId.trim(),
            field: 'policy.policyId',
            matchedValue: event.policy.policyId.trim(),
            matchStrength: 'metadata_attribute',
            confidence: 'low',
            explanationPrefix: 'Metadata-level match on same policy family (different versions)',
          },
          event,
        );
      }
    }

    // 6. Shared reviewer & repeated reviewer involvement tracking
    const reviewerId =
      event.reviewer?.reviewerId?.trim() ??
      (event.eventType === 'evidence_review' ||
      event.eventType === 'human_approval' ||
      event.eventType === 'appeal_reconsideration' ||
      event.eventType === 'approval_recorded'
        ? event.actorId.trim()
        : undefined);

    if (reviewerId) {
      addToBucket(
        buckets,
        `reviewer:${reviewerId}`,
        {
          relationshipType: 'shared_reviewer',
          key: reviewerId,
          field: 'reviewer.reviewerId',
          matchedValue: reviewerId,
          matchStrength: 'composite_identifier',
          confidence: 'medium',
          explanationPrefix: 'Repeated reviewer involvement by',
        },
        event,
      );

      let revStats = reviewerMap.get(reviewerId);
      if (!revStats) {
        revStats = { decisions: new Set(), events: new Set(), roles: new Set() };
        reviewerMap.set(reviewerId, revStats);
      }
      revStats.decisions.add(event.decisionId);
      revStats.events.add(event.eventId);
      if (event.reviewer?.role) {
        revStats.roles.add(event.reviewer.role);
      }
    }

    // 7. Related appeal (exact appealId match)
    if (event.appealId?.trim()) {
      const appealId = event.appealId.trim();
      addToBucket(
        buckets,
        `appeal:${appealId}`,
        {
          relationshipType: 'related_appeal',
          key: appealId,
          field: 'appealId',
          matchedValue: appealId,
          matchStrength: 'exact_identifier',
          confidence: 'high',
          explanationPrefix: 'Shared appeal identifier reference on',
        },
        event,
      );
    }

    // 8. Related remediation (exact remediationId match)
    if (event.remediationId?.trim()) {
      const remediationId = event.remediationId.trim();
      addToBucket(
        buckets,
        `remediation:${remediationId}`,
        {
          relationshipType: 'related_remediation',
          key: remediationId,
          field: 'remediationId',
          matchedValue: remediationId,
          matchStrength: 'exact_identifier',
          confidence: 'high',
          explanationPrefix: 'Shared remediation workflow identifier on',
        },
        event,
      );
    }
  }

  const allowedTypes = new Set<AuditCorrelationRelationshipType>(
    options.relationshipTypes ?? ALL_RELATIONSHIP_TYPES,
  );
  const minConfidenceRank = CONFIDENCE_RANK[options.minConfidence ?? 'low'];
  const targetDecisions =
    options.decisionIds && options.decisionIds.length > 0 ? new Set(options.decisionIds) : null;

  const correlations = buildPairCorrelations(
    buckets,
    allowedTypes,
    minConfidenceRank,
    targetDecisions,
    options.requireBothInTargetSet ?? false,
  );

  const byRelationshipType: Record<AuditCorrelationRelationshipType, number> = {
    shared_transaction: 0,
    shared_account: 0,
    shared_asset: 0,
    shared_evidence: 0,
    shared_policy_version: 0,
    shared_reviewer: 0,
    related_appeal: 0,
    related_remediation: 0,
  };
  for (const corr of correlations) {
    byRelationshipType[corr.relationshipType] += 1;
  }

  const allDecisions = [...new Set(filteredEvents.map((e) => e.decisionId))].sort();
  const correlatedDecisions = new Set<string>();
  for (const corr of correlations) {
    correlatedDecisions.add(corr.decisionIds[0]);
    correlatedDecisions.add(corr.decisionIds[1]);
  }
  const uncorrelatedDecisionIds = allDecisions.filter((id) => !correlatedDecisions.has(id));

  const reviewerInvolvement: ReviewerInvolvementSummary[] = [...reviewerMap.entries()]
    .map(([reviewerId, info]) => {
      const decisionIds = [...info.decisions].sort();
      return {
        reviewerId,
        decisionIds,
        decisionCount: decisionIds.length,
        eventIds: [...info.events].sort(),
        roles: [...info.roles].sort(),
        repeatedInvolvement: decisionIds.length > 1,
      };
    })
    .sort((a, b) => b.decisionCount - a.decisionCount || a.reviewerId.localeCompare(b.reviewerId));

  return {
    correlations,
    byRelationshipType,
    reviewerInvolvement,
    uncorrelatedDecisionIds,
    warnings,
    rulesDocumentation: CORRELATION_CONFIDENCE_RULES,
  };
}
