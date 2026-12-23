/**
 * Inconsistent-Outcome Investigation Engine (ISSUE-541).
 *
 * Surfaces investigation candidates where related or comparable compliance
 * decisions received conflicting outcomes or conflicting review approvals.
 * Every result is framed strictly as a candidate for human investigation and
 * NEVER asserts a confirmed compliance violation or wrongdoing.
 */

import {
  AuditRecordValidationWarning,
  canonicalEvidenceRef,
  canonicalizeAsset,
  canonicalPolicyVersion,
  ComplianceAuditEvent,
  CorrelationEvidenceField,
  CorrelationMatchStrength,
  DecisionAuditSummary,
  DecisionOutcome,
  sortAuditEvents,
  validateAuditEvents,
} from './audit-correlation';
import { summarizeDecisions } from './audit-query-engine';

export type InconsistencyCategory =
  | 'similar_transactions_different_outcomes'
  | 'shared_evidence_conflicting_outcomes'
  | 'same_policy_version_different_outcomes'
  | 'conflicting_review_approvals';

export const INVESTIGATION_CANDIDATE_DISCLAIMER =
  'Investigation candidate only: divergent outcomes or review records do NOT establish a compliance violation. Differences may reflect legitimate timing, updated evidence, policy exceptions, risk context, or authorized appeal overrides.';

export interface OutcomeConsistencyOptions {
  /**
   * Relative amount tolerance for considering two transactions with the same
   * asset and operation type comparable. Default: 0.15 (15%).
   */
  amountToleranceRatio?: number;
  /** Restrict checks to specific categories. Defaults to all 4 categories. */
  categories?: InconsistencyCategory[];
}

export interface InconsistencyCandidate {
  candidateId: string;
  category: InconsistencyCategory;
  decisionIds: string[];
  observedOutcomes: Record<string, DecisionOutcome | string>;
  matchStrength: CorrelationMatchStrength;
  rationale: string;
  disclaimer: string;
  matchingAttributes: CorrelationEvidenceField[];
  sourceEventIds: string[];
}

export interface OutcomeConsistencyReport {
  candidates: InconsistencyCandidate[];
  summaryByCategory: Record<InconsistencyCategory, number>;
  evaluatedDecisionCount: number;
  skippedDecisions: Array<{ decisionId: string; reason: string }>;
  warnings: AuditRecordValidationWarning[];
  disclaimer: string;
}

const ALL_INCONSISTENCY_CATEGORIES: readonly InconsistencyCategory[] = [
  'similar_transactions_different_outcomes',
  'shared_evidence_conflicting_outcomes',
  'same_policy_version_different_outcomes',
  'conflicting_review_approvals',
];

function isConflictingOutcomePair(a: DecisionOutcome, b: DecisionOutcome): boolean {
  return (a === 'approved' && b === 'rejected') || (a === 'rejected' && b === 'approved');
}

function amountsAreComparable(
  amountA: string | undefined,
  amountB: string | undefined,
  toleranceRatio: number,
): boolean {
  if (amountA === undefined || amountB === undefined) return true;
  const numA = Number(amountA);
  const numB = Number(amountB);
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return false;
  const maxVal = Math.max(Math.abs(numA), Math.abs(numB));
  if (maxVal === 0) return true;
  return Math.abs(numA - numB) / maxVal <= toleranceRatio;
}

function pairEventIds(
  eventsByDecision: Map<string, ComplianceAuditEvent[]>,
  decisionIds: readonly string[],
  predicate: (event: ComplianceAuditEvent) => boolean,
): string[] {
  const ids = new Set<string>();
  for (const decisionId of decisionIds) {
    for (const event of eventsByDecision.get(decisionId) ?? []) {
      if (predicate(event)) {
        ids.add(event.eventId);
      }
    }
  }
  return [...ids].sort();
}

/**
 * Evaluates compliance audit events to detect potentially inconsistent outcomes
 * and conflicting review approvals as investigation candidates.
 */
export function checkOutcomeConsistency(
  events: readonly ComplianceAuditEvent[],
  options: OutcomeConsistencyOptions = {},
): OutcomeConsistencyReport {
  const validation = validateAuditEvents(events);
  const warnings = [...validation.warnings];
  const validEvents = sortAuditEvents(validation.validEvents);
  const summaries = summarizeDecisions(validEvents);
  const toleranceRatio = options.amountToleranceRatio ?? 0.15;
  const allowedCategories = new Set<InconsistencyCategory>(
    options.categories ?? ALL_INCONSISTENCY_CATEGORIES,
  );

  const eventsByDecision = new Map<string, ComplianceAuditEvent[]>();
  for (const ev of validEvents) {
    const list = eventsByDecision.get(ev.decisionId) ?? [];
    list.push(ev);
    eventsByDecision.set(ev.decisionId, list);
  }

  const skippedDecisions: Array<{ decisionId: string; reason: string }> = [];
  const decidedSummaries: DecisionAuditSummary[] = [];

  for (const summary of summaries) {
    const outcome = summary.decision.outcome;
    if (outcome === 'approved' || outcome === 'rejected') {
      decidedSummaries.push(summary);
    } else {
      skippedDecisions.push({
        decisionId: summary.decision.decisionId,
        reason: `Outcome is "${outcome}" (not a finalized approved/rejected outcome).`,
      });
    }
  }

  const candidateMap = new Map<string, InconsistencyCandidate>();
  const registerCandidate = (candidate: InconsistencyCandidate): void => {
    if (!candidateMap.has(candidate.candidateId)) {
      candidateMap.set(candidate.candidateId, candidate);
    }
  };

  // Pairwise cross-decision checks across finalized decisions.
  for (let i = 0; i < decidedSummaries.length; i += 1) {
    for (let j = i + 1; j < decidedSummaries.length; j += 1) {
      const a = decidedSummaries[i];
      const b = decidedSummaries[j];
      const idA = a.decision.decisionId;
      const idB = b.decision.decisionId;
      const outcomeA = a.decision.outcome;
      const outcomeB = b.decision.outcome;
      const pairIds = [idA, idB].sort();
      const observedOutcomes: Record<string, DecisionOutcome> = {
        [idA]: outcomeA,
        [idB]: outcomeB,
      };

      if (!isConflictingOutcomePair(outcomeA, outcomeB)) {
        continue;
      }

      // 1. Similar transactions received different outcomes
      if (allowedCategories.has('similar_transactions_different_outcomes')) {
        const txHashesB = new Set(b.transactions.map((t) => t.transactionHash.toLowerCase()));
        let matchedExactTx = false;

        for (const txA of a.transactions) {
          const hash = txA.transactionHash.toLowerCase();
          if (txHashesB.has(hash)) {
            matchedExactTx = true;
            const sourceEventIds = pairEventIds(
              eventsByDecision,
              pairIds,
              (e) =>
                e.transaction?.transactionHash?.toLowerCase() === hash ||
                e.decisionState === 'approved' ||
                e.decisionState === 'rejected',
            );
            registerCandidate({
              candidateId: `tx-conflict:${pairIds.join(':')}:${hash}`,
              category: 'similar_transactions_different_outcomes',
              decisionIds: pairIds,
              observedOutcomes,
              matchStrength: 'exact_identifier',
              rationale: `Decisions ${idA} (${outcomeA}) and ${idB} (${outcomeB}) reference the exact same Stellar transaction hash "${hash}" yet recorded opposing outcomes.`,
              disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
              matchingAttributes: [
                {
                  field: 'transaction.transactionHash',
                  matchedValue: hash,
                  matchStrength: 'exact_identifier',
                },
              ],
              sourceEventIds,
            });
          }
        }

        if (!matchedExactTx) {
          // Comparable transactions: same asset + same operationType + amounts within tolerance
          const assetsA = new Set(a.assets.map((asset) => canonicalizeAsset(asset).assetId));
          const sharedAssets = b.assets
            .map((asset) => canonicalizeAsset(asset).assetId)
            .filter((assetId) => assetsA.has(assetId));

          for (const txA of a.transactions) {
            for (const txB of b.transactions) {
              if (
                sharedAssets.length > 0 &&
                txA.operationType &&
                txB.operationType &&
                txA.operationType === txB.operationType &&
                amountsAreComparable(txA.amount, txB.amount, toleranceRatio)
              ) {
                const assetId = sharedAssets[0];
                const sourceEventIds = pairEventIds(
                  eventsByDecision,
                  pairIds,
                  (e) =>
                    e.transaction !== undefined ||
                    e.decisionState === 'approved' ||
                    e.decisionState === 'rejected',
                );
                registerCandidate({
                  candidateId: `similar-tx:${pairIds.join(':')}:${assetId}:${txA.operationType}`,
                  category: 'similar_transactions_different_outcomes',
                  decisionIds: pairIds,
                  observedOutcomes,
                  matchStrength: 'metadata_attribute',
                  rationale: `Decisions ${idA} (${outcomeA}) and ${idB} (${outcomeB}) evaluated comparable "${txA.operationType}" transactions for asset "${assetId}" (amounts ${txA.amount ?? 'unspecified'} vs ${txB.amount ?? 'unspecified'}) with opposing outcomes.`,
                  disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
                  matchingAttributes: [
                    {
                      field: 'assets.assetId',
                      matchedValue: assetId,
                      matchStrength:
                        assetId === 'native' ? 'composite_identifier' : 'exact_identifier',
                    },
                    {
                      field: 'transaction.operationType',
                      matchedValue: txA.operationType,
                      matchStrength: 'metadata_attribute',
                    },
                  ],
                  sourceEventIds,
                });
              }
            }
          }
        }
      }

      // 2. Same evidence reference appears in conflicting decisions
      if (allowedCategories.has('shared_evidence_conflicting_outcomes')) {
        const bExactEvidence = new Set(b.evidence.map((e) => canonicalEvidenceRef(e)));
        const bEvidenceIds = new Set(b.evidence.map((e) => e.evidenceId));
        const flaggedEvidenceIds = new Set<string>();

        for (const evA of a.evidence) {
          const exactRef = canonicalEvidenceRef(evA);
          if (evA.revisionId && bExactEvidence.has(exactRef)) {
            flaggedEvidenceIds.add(evA.evidenceId);
            const sourceEventIds = pairEventIds(
              eventsByDecision,
              pairIds,
              (e) =>
                (e.evidence ?? []).some((ref) => canonicalEvidenceRef(ref) === exactRef) ||
                e.decisionState === 'approved' ||
                e.decisionState === 'rejected',
            );
            registerCandidate({
              candidateId: `evidence-conflict:${pairIds.join(':')}:${exactRef}`,
              category: 'shared_evidence_conflicting_outcomes',
              decisionIds: pairIds,
              observedOutcomes,
              matchStrength: 'exact_identifier',
              rationale: `Exact evidence revision "${exactRef}" appears in both ${idA} (${outcomeA}) and ${idB} (${outcomeB}) with conflicting decision outcomes.`,
              disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
              matchingAttributes: [
                {
                  field: 'evidence.evidenceId@revisionId',
                  matchedValue: exactRef,
                  matchStrength: 'exact_identifier',
                },
              ],
              sourceEventIds,
            });
          } else if (!flaggedEvidenceIds.has(evA.evidenceId) && bEvidenceIds.has(evA.evidenceId)) {
            flaggedEvidenceIds.add(evA.evidenceId);
            const sourceEventIds = pairEventIds(
              eventsByDecision,
              pairIds,
              (e) =>
                (e.evidence ?? []).some((ref) => ref.evidenceId === evA.evidenceId) ||
                e.decisionState === 'approved' ||
                e.decisionState === 'rejected',
            );
            registerCandidate({
              candidateId: `evidence-conflict:${pairIds.join(':')}:${evA.evidenceId}`,
              category: 'shared_evidence_conflicting_outcomes',
              decisionIds: pairIds,
              observedOutcomes,
              matchStrength: 'composite_identifier',
              rationale: `Evidence identifier "${evA.evidenceId}" appears in conflicting decisions ${idA} (${outcomeA}) and ${idB} (${outcomeB}); verify whether differing revisions explain the divergence.`,
              disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
              matchingAttributes: [
                {
                  field: 'evidence.evidenceId',
                  matchedValue: evA.evidenceId,
                  matchStrength: 'composite_identifier',
                },
              ],
              sourceEventIds,
            });
          }
        }
      }

      // 3. Same policy version produced different outcomes under comparable conditions
      if (allowedCategories.has('same_policy_version_different_outcomes')) {
        const policiesB = new Set(b.policies.map((p) => canonicalPolicyVersion(p)));
        const sharedPolicies = a.policies
          .map((p) => canonicalPolicyVersion(p))
          .filter((pv) => policiesB.has(pv));

        if (sharedPolicies.length > 0) {
          const accountsA = new Set(a.accounts.map((acc) => acc.publicKey));
          const sharedAccounts = b.accounts
            .map((acc) => acc.publicKey)
            .filter((pk) => accountsA.has(pk));

          const assetsA = new Set(a.assets.map((asset) => canonicalizeAsset(asset).assetId));
          const sharedAssets = b.assets
            .map((asset) => canonicalizeAsset(asset).assetId)
            .filter((assetId) => assetsA.has(assetId));

          const sharedOpType = a.transactions.find((tA) =>
            b.transactions.some(
              (tB) =>
                tA.operationType &&
                tB.operationType &&
                tA.operationType === tB.operationType &&
                amountsAreComparable(tA.amount, tB.amount, toleranceRatio),
            ),
          )?.operationType;

          const hasComparableCondition =
            sharedAccounts.length > 0 || (sharedAssets.length > 0 && sharedOpType !== undefined);

          if (hasComparableCondition) {
            for (const policyVersion of sharedPolicies) {
              const matchingAttributes: CorrelationEvidenceField[] = [
                {
                  field: 'policy.policyId@version',
                  matchedValue: policyVersion,
                  matchStrength: 'composite_identifier',
                },
              ];
              if (sharedAccounts.length > 0) {
                matchingAttributes.push({
                  field: 'accounts.publicKey',
                  matchedValue: sharedAccounts[0],
                  matchStrength: 'exact_identifier',
                });
              }
              if (sharedAssets.length > 0) {
                matchingAttributes.push({
                  field: 'assets.assetId',
                  matchedValue: sharedAssets[0],
                  matchStrength:
                    sharedAssets[0] === 'native' ? 'composite_identifier' : 'exact_identifier',
                });
              }
              if (sharedOpType) {
                matchingAttributes.push({
                  field: 'transaction.operationType',
                  matchedValue: sharedOpType,
                  matchStrength: 'metadata_attribute',
                });
              }

              const sourceEventIds = pairEventIds(
                eventsByDecision,
                pairIds,
                (e) =>
                  (e.policy !== undefined && canonicalPolicyVersion(e.policy) === policyVersion) ||
                  e.decisionState === 'approved' ||
                  e.decisionState === 'rejected',
              );

              registerCandidate({
                candidateId: `policy-conflict:${pairIds.join(':')}:${policyVersion}`,
                category: 'same_policy_version_different_outcomes',
                decisionIds: pairIds,
                observedOutcomes,
                matchStrength: 'composite_identifier',
                rationale: `Policy version "${policyVersion}" produced opposing outcomes for ${idA} (${outcomeA}) and ${idB} (${outcomeB}) under comparable transaction/account conditions.`,
                disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
                matchingAttributes,
                sourceEventIds,
              });
            }
          }
        }
      }
    }
  }

  // 4. Conflicting review approval information (within a decision or across same-tx decisions)
  if (allowedCategories.has('conflicting_review_approvals')) {
    // 4a. Intra-decision conflicting reviewer approvals without superseding appeal/correction
    for (const summary of summaries) {
      const decisionId = summary.decision.decisionId;
      const decisionEvents = eventsByDecision.get(decisionId) ?? [];
      const approvalEvents = decisionEvents.filter(
        (e) =>
          e.reviewer?.approvalStatus === 'approved' || e.reviewer?.approvalStatus === 'rejected',
      );
      const hasApproved = approvalEvents.some((e) => e.reviewer?.approvalStatus === 'approved');
      const hasRejected = approvalEvents.some((e) => e.reviewer?.approvalStatus === 'rejected');
      const hasReconcilingEvent = decisionEvents.some(
        (e) => e.eventType === 'correction' || e.eventType === 'appeal_reconsideration',
      );

      if (hasApproved && hasRejected && !hasReconcilingEvent) {
        const statuses = approvalEvents.map(
          (e) => `${e.reviewer!.reviewerId}:${e.reviewer!.approvalStatus}`,
        );
        registerCandidate({
          candidateId: `review-conflict:intra:${decisionId}`,
          category: 'conflicting_review_approvals',
          decisionIds: [decisionId],
          observedOutcomes: {
            [decisionId]: `${summary.decision.outcome} (reviews: ${statuses.join(', ')})`,
          },
          matchStrength: 'exact_identifier',
          rationale: `Decision "${decisionId}" contains conflicting reviewer approval records (${statuses.join(', ')}) without a recorded correction or appeal reconsideration reconciling them.`,
          disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
          matchingAttributes: [
            {
              field: 'reviewer.approvalStatus',
              matchedValue: statuses.join(' vs '),
              matchStrength: 'exact_identifier',
            },
          ],
          sourceEventIds: approvalEvents.map((e) => e.eventId).sort(),
        });
      }
    }

    // 4b. Cross-decision conflicting reviewer approvals on the same transaction hash
    const txApprovals = new Map<
      string,
      Array<{
        decisionId: string;
        reviewerId: string;
        status: 'approved' | 'rejected';
        eventId: string;
      }>
    >();

    for (const summary of summaries) {
      const decisionId = summary.decision.decisionId;
      const decisionEvents = eventsByDecision.get(decisionId) ?? [];
      const txHashes = summary.transactions.map((t) => t.transactionHash.toLowerCase());
      if (txHashes.length === 0) continue;

      for (const ev of decisionEvents) {
        if (
          ev.reviewer?.approvalStatus === 'approved' ||
          ev.reviewer?.approvalStatus === 'rejected'
        ) {
          for (const hash of txHashes) {
            const list = txApprovals.get(hash) ?? [];
            list.push({
              decisionId,
              reviewerId: ev.reviewer.reviewerId,
              status: ev.reviewer.approvalStatus,
              eventId: ev.eventId,
            });
            txApprovals.set(hash, list);
          }
        }
      }
    }

    for (const [txHash, records] of txApprovals.entries()) {
      const distinctDecisions = [...new Set(records.map((r) => r.decisionId))].sort();
      if (distinctDecisions.length < 2) continue;
      const statuses = new Set(records.map((r) => r.status));
      if (statuses.has('approved') && statuses.has('rejected')) {
        const observedOutcomes: Record<string, string> = {};
        for (const r of records) {
          observedOutcomes[r.decisionId] = `${r.reviewerId}:${r.status}`;
        }
        registerCandidate({
          candidateId: `review-conflict:tx:${distinctDecisions.join(':')}:${txHash}`,
          category: 'conflicting_review_approvals',
          decisionIds: distinctDecisions,
          observedOutcomes,
          matchStrength: 'exact_identifier',
          rationale: `Review records across decisions (${distinctDecisions.join(', ')}) referencing transaction "${txHash}" show conflicting approval statuses (${records.map((r) => `${r.decisionId}/${r.reviewerId}=${r.status}`).join(', ')}).`,
          disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
          matchingAttributes: [
            {
              field: 'transaction.transactionHash',
              matchedValue: txHash,
              matchStrength: 'exact_identifier',
            },
            {
              field: 'reviewer.approvalStatus',
              matchedValue: 'approved vs rejected',
              matchStrength: 'exact_identifier',
            },
          ],
          sourceEventIds: [...new Set(records.map((r) => r.eventId))].sort(),
        });
      }
    }
  }

  const candidates = [...candidateMap.values()].sort(
    (a, b) => a.category.localeCompare(b.category) || a.candidateId.localeCompare(b.candidateId),
  );

  const summaryByCategory: Record<InconsistencyCategory, number> = {
    similar_transactions_different_outcomes: 0,
    shared_evidence_conflicting_outcomes: 0,
    same_policy_version_different_outcomes: 0,
    conflicting_review_approvals: 0,
  };
  for (const c of candidates) {
    summaryByCategory[c.category] += 1;
  }

  return {
    candidates,
    summaryByCategory,
    evaluatedDecisionCount: decidedSummaries.length,
    skippedDecisions: skippedDecisions.sort((a, b) => a.decisionId.localeCompare(b.decisionId)),
    warnings,
    disclaimer: INVESTIGATION_CANDIDATE_DISCLAIMER,
  };
}
