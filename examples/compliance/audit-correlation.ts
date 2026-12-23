/**
 * Audit correlation models, relationship definitions, validation helpers, and
 * ISSUE-540 lifecycle event adapters for the Stellar Transaction Compliance
 * Audit Trail Query and Cross-Decision Correlation Engine (ISSUE-541).
 *
 * Application-level investigation model: compliance decisions are stored
 * off-ledger and Stellar transaction hashes, account public keys, and assets
 * are treated strictly as references, never as proof of compliance status,
 * account ownership, or legal identity.
 */

import { Asset, StrKey } from '@stellar/stellar-sdk';
import {
  EventReader,
  EvidenceRevisionRef,
  LifecycleEvent,
  LifecycleEventType,
  LifecycleState,
} from './decision-lifecycle/types';

export type AuditDecisionState = LifecycleState;

export type AuditEventType =
  | LifecycleEventType
  | 'policy_evaluated'
  | 'approval_recorded'
  | 'appeal_linked'
  | 'remediation_initiated'
  | 'remediation_verified';

export type AuditCorrelationRelationshipType =
  | 'shared_transaction'
  | 'shared_account'
  | 'shared_asset'
  | 'shared_evidence'
  | 'shared_policy_version'
  | 'shared_reviewer'
  | 'related_appeal'
  | 'related_remediation';

export const ALL_RELATIONSHIP_TYPES: readonly AuditCorrelationRelationshipType[] = [
  'shared_transaction',
  'shared_account',
  'shared_asset',
  'shared_evidence',
  'shared_policy_version',
  'shared_reviewer',
  'related_appeal',
  'related_remediation',
];

export type DecisionOutcome =
  'approved' | 'rejected' | 'pending' | 'revalidation_required' | 'unknown';

export type CorrelationMatchStrength =
  'exact_identifier' | 'composite_identifier' | 'metadata_attribute';

export type CorrelationConfidenceLevel = 'high' | 'medium' | 'low';

export const CONFIDENCE_RANK: Record<CorrelationConfidenceLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

export const CORRELATION_CONFIDENCE_RULES: readonly string[] = [
  'high (exact_identifier): Exact match on a primary reference identifier — 64-hex transaction hash, Ed25519 account public key, non-native CODE:ISSUER asset identifier, evidenceId@revisionId, evidence contentHash, appealId, or remediationId.',
  'medium (composite_identifier): Shared decision context without exact revision/issuer specificity — same evidenceId across different/unspecified revisions, same policyId@version, same reviewerId, or native XLM asset.',
  'low (metadata_attribute): Weaker metadata-level match — same asset code with differing/missing issuers, same policyId across different policy versions, or shared workflow/metadata attributes.',
  'Confidence indicates match exactness only and is NOT a risk score, wrongdoing indicator, or proof of compliance violation.',
];

export const NON_ATTRIBUTION_NOTE =
  'Shared transaction hashes, account public keys, assets, evidence, policies, or reviewers establish a correlation candidate only; they do not prove wrongdoing, account ownership, legal identity, or Stellar ledger compliance status.';

export interface StellarTransactionReference {
  transactionHash: string;
  network?: 'public' | 'testnet' | 'futurenet' | 'standalone' | string;
  ledger?: number;
  operationType?: string;
  /** Optional decimal amount string used only for comparable-transaction checks. */
  amount?: string;
  memoHash?: string;
}

export interface StellarAccountReference {
  publicKey: string;
  role?: 'source' | 'destination' | 'issuer' | 'sponsor' | 'signer' | 'counterparty';
}

export interface StellarAssetReference {
  /** Canonical identifier: 'native' for XLM or 'CODE:ISSUER' for issued assets. */
  assetId: string;
  code: string;
  issuer?: string;
  isNative: boolean;
}

export interface AuditEvidenceReference {
  evidenceId: string;
  revisionId?: string;
  category?: string;
  contentHash?: string;
}

export interface PolicyVersionReference {
  policyId: string;
  version: string;
  ruleSet?: string;
  jurisdiction?: string;
}

export interface ReviewerApprovalReference {
  reviewerId: string;
  role?: 'primary_reviewer' | 'secondary_reviewer' | 'approver' | 'appeal_reviewer' | 'auditor';
  approvalStatus?: 'approved' | 'rejected' | 'escalated' | 'abstained' | 'pending';
  reviewedAt?: string;
  rationaleCode?: string;
}

export interface ComplianceDecisionReference {
  decisionId: string;
  state: AuditDecisionState | null;
  outcome: DecisionOutcome;
  workflowId?: string;
  appealIds: string[];
  remediationIds: string[];
}

export interface ComplianceAuditEvent {
  eventId: string;
  decisionId: string;
  eventType: AuditEventType;
  decisionState: AuditDecisionState;
  previousState?: AuditDecisionState | null;
  timestamp: string;
  sequence?: number;
  actorId: string;
  transaction?: StellarTransactionReference;
  accounts?: StellarAccountReference[];
  assets?: StellarAssetReference[];
  evidence?: AuditEvidenceReference[];
  policy?: PolicyVersionReference;
  reviewer?: ReviewerApprovalReference;
  appealId?: string;
  remediationId?: string;
  workflowId?: string;
  correctsEventId?: string;
  metadata?: Record<string, string>;
}

export interface CorrelationEvidenceField {
  field: string;
  matchedValue: string;
  matchStrength: CorrelationMatchStrength;
}

export interface DecisionCorrelationResult {
  correlationId: string;
  decisionIds: [string, string];
  relationshipType: AuditCorrelationRelationshipType;
  confidence: CorrelationConfidenceLevel;
  matchStrength: CorrelationMatchStrength;
  matchingFields: CorrelationEvidenceField[];
  explanation: string;
  nonAttributionNote: string;
  sourceEventIds: string[];
  decisionEventRefs: Record<string, string[]>;
  observedTimeRange: {
    earliest: string | null;
    latest: string | null;
  };
}

export type AuditValidationWarningCode =
  | 'missing_field'
  | 'invalid_timestamp'
  | 'invalid_transaction_hash'
  | 'invalid_account_key'
  | 'invalid_asset'
  | 'secret_key_detected'
  | 'incomplete_decision_record'
  | 'duplicate_event_id'
  | 'invalid_query_parameter';

export interface AuditRecordValidationWarning {
  code: AuditValidationWarningCode;
  severity: 'warning' | 'error';
  eventId?: string;
  decisionId?: string;
  field?: string;
  message: string;
}

export interface AuditValidationResult {
  validEvents: ComplianceAuditEvent[];
  malformedEvents: ComplianceAuditEvent[];
  warnings: AuditRecordValidationWarning[];
}

export interface DecisionAuditSummary {
  decision: ComplianceDecisionReference;
  eventIds: string[];
  eventCount: number;
  transactions: StellarTransactionReference[];
  accounts: StellarAccountReference[];
  assets: StellarAssetReference[];
  evidence: AuditEvidenceReference[];
  policies: PolicyVersionReference[];
  reviewers: ReviewerApprovalReference[];
  earliestTimestamp: string | null;
  latestTimestamp: string | null;
  missingFields: string[];
  isComplete: boolean;
}

const TX_HASH_REGEX = /^[0-9a-fA-F]{64}$/;

export function isValidTransactionHash(value: string): boolean {
  return typeof value === 'string' && TX_HASH_REGEX.test(value.trim());
}

export function isValidStellarPublicKey(value: string): boolean {
  return typeof value === 'string' && StrKey.isValidEd25519PublicKey(value.trim());
}

export function containsStellarSecretSeed(value: string): boolean {
  return typeof value === 'string' && StrKey.isValidEd25519SecretSeed(value.trim());
}

export function canonicalPolicyVersion(
  policy: Pick<PolicyVersionReference, 'policyId' | 'version'>,
): string {
  return `${policy.policyId.trim()}@${policy.version.trim()}`;
}

export function canonicalEvidenceRef(
  evidence: Pick<AuditEvidenceReference, 'evidenceId' | 'revisionId'>,
): string {
  return evidence.revisionId
    ? `${evidence.evidenceId.trim()}@${evidence.revisionId.trim()}`
    : evidence.evidenceId.trim();
}

export function canonicalizeAsset(
  input: Asset | StellarAssetReference | string,
): StellarAssetReference {
  if (input instanceof Asset) {
    if (input.isNative()) {
      return { assetId: 'native', code: 'XLM', isNative: true };
    }
    const code = input.getCode();
    const issuer = input.getIssuer();
    return {
      assetId: `${code}:${issuer}`,
      code,
      issuer,
      isNative: false,
    };
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.toLowerCase() === 'native' || trimmed.toUpperCase() === 'XLM') {
      return { assetId: 'native', code: 'XLM', isNative: true };
    }
    const [code, issuer] = trimmed.split(':');
    if (issuer) {
      return {
        assetId: `${code}:${issuer}`,
        code,
        issuer,
        isNative: false,
      };
    }
    return {
      assetId: trimmed,
      code: trimmed,
      isNative: false,
    };
  }

  if (input.isNative || input.assetId.toLowerCase() === 'native') {
    return { assetId: 'native', code: input.code || 'XLM', isNative: true };
  }

  const code = input.code.trim();
  const issuer = input.issuer?.trim();
  const assetId = issuer ? `${code}:${issuer}` : input.assetId.trim() || code;
  return {
    assetId,
    code,
    ...(issuer ? { issuer } : {}),
    isNative: false,
  };
}

export function inferDecisionOutcome(events: readonly ComplianceAuditEvent[]): DecisionOutcome {
  const ordered = sortAuditEvents(events);
  let outcome: DecisionOutcome = 'unknown';

  for (const event of ordered) {
    if (event.decisionState === 'approved') {
      outcome = 'approved';
    } else if (event.decisionState === 'rejected') {
      outcome = 'rejected';
    } else if (event.decisionState === 'revalidation_required') {
      outcome = 'revalidation_required';
    } else if (
      event.decisionState === 'created' ||
      event.decisionState === 'verification_complete' ||
      event.decisionState === 'evidence_review' ||
      event.decisionState === 'appeal_submitted' ||
      event.decisionState === 'appeal_under_review'
    ) {
      if (outcome === 'unknown') {
        outcome = 'pending';
      }
    }

    if (event.reviewer?.approvalStatus === 'approved' && event.eventType !== 'evidence_review') {
      if (
        event.decisionState === 'appeal_resolved' ||
        event.decisionState === 'outcome_implemented' ||
        event.decisionState === 'closed'
      ) {
        outcome = 'approved';
      }
    } else if (
      event.reviewer?.approvalStatus === 'rejected' &&
      event.eventType !== 'evidence_review'
    ) {
      if (
        event.decisionState === 'appeal_resolved' ||
        event.decisionState === 'outcome_implemented' ||
        event.decisionState === 'closed'
      ) {
        outcome = 'rejected';
      }
    }
  }

  return outcome;
}

export function sortAuditEvents(events: readonly ComplianceAuditEvent[]): ComplianceAuditEvent[] {
  return [...events].sort((a, b) => {
    const timeA = Date.parse(a.timestamp);
    const timeB = Date.parse(b.timestamp);
    const validA = !Number.isNaN(timeA);
    const validB = !Number.isNaN(timeB);
    if (a.decisionId === b.decisionId && a.sequence !== undefined && b.sequence !== undefined) {
      if (a.sequence !== b.sequence) return a.sequence - b.sequence;
    }
    if (validA && validB && timeA !== timeB) return timeA - timeB;
    if (validA !== validB) return validA ? -1 : 1;
    const decCmp = (a.decisionId ?? '').localeCompare(b.decisionId ?? '');
    if (decCmp !== 0) return decCmp;
    return (a.eventId ?? '').localeCompare(b.eventId ?? '');
  });
}

function scanEventForSecrets(event: ComplianceAuditEvent): string | null {
  const candidates: Array<[string, string | undefined]> = [
    ['actorId', event.actorId],
    ['transaction.transactionHash', event.transaction?.transactionHash],
    ['appealId', event.appealId],
    ['remediationId', event.remediationId],
    ['workflowId', event.workflowId],
  ];

  for (const account of event.accounts ?? []) {
    candidates.push(['accounts.publicKey', account.publicKey]);
  }
  for (const asset of event.assets ?? []) {
    candidates.push(['assets.issuer', asset.issuer]);
  }
  for (const [key, value] of Object.entries(event.metadata ?? {})) {
    candidates.push([`metadata.${key}`, value]);
  }

  for (const [field, value] of candidates) {
    if (value && containsStellarSecretSeed(value)) {
      return field;
    }
  }
  return null;
}

export function validateAuditEvents(
  events: readonly ComplianceAuditEvent[],
): AuditValidationResult {
  const validEvents: ComplianceAuditEvent[] = [];
  const malformedEvents: ComplianceAuditEvent[] = [];
  const warnings: AuditRecordValidationWarning[] = [];
  const seenEventIds = new Set<string>();

  for (const event of events) {
    let isMalformed = false;

    const secretField = scanEventForSecrets(event);
    if (secretField) {
      isMalformed = true;
      warnings.push({
        code: 'secret_key_detected',
        severity: 'error',
        eventId: event.eventId || undefined,
        decisionId: event.decisionId || undefined,
        field: secretField,
        message: `Event ${event.eventId || '(unnamed)'} contains a Stellar secret seed in ${secretField} and was excluded from processing.`,
      });
    }

    for (const requiredField of [
      'eventId',
      'decisionId',
      'eventType',
      'decisionState',
      'actorId',
    ] as const) {
      const value = event[requiredField];
      if (typeof value !== 'string' || !value.trim()) {
        isMalformed = true;
        warnings.push({
          code: 'missing_field',
          severity: 'error',
          eventId: event.eventId || undefined,
          decisionId: event.decisionId || undefined,
          field: requiredField,
          message: `Audit event is missing required field "${requiredField}".`,
        });
      }
    }

    if (typeof event.timestamp !== 'string' || Number.isNaN(Date.parse(event.timestamp))) {
      isMalformed = true;
      warnings.push({
        code: 'invalid_timestamp',
        severity: 'error',
        eventId: event.eventId || undefined,
        decisionId: event.decisionId || undefined,
        field: 'timestamp',
        message: `Event ${event.eventId || '(unnamed)'} has an invalid ISO timestamp: "${String(event.timestamp)}".`,
      });
    }

    if (event.eventId && seenEventIds.has(event.eventId)) {
      warnings.push({
        code: 'duplicate_event_id',
        severity: 'warning',
        eventId: event.eventId,
        decisionId: event.decisionId || undefined,
        field: 'eventId',
        message: `Duplicate audit eventId "${event.eventId}" detected.`,
      });
    } else if (event.eventId) {
      seenEventIds.add(event.eventId);
    }

    if (event.transaction && !isValidTransactionHash(event.transaction.transactionHash)) {
      warnings.push({
        code: 'invalid_transaction_hash',
        severity: 'warning',
        eventId: event.eventId || undefined,
        decisionId: event.decisionId || undefined,
        field: 'transaction.transactionHash',
        message: `Event ${event.eventId || '(unnamed)'} has a non-standard transaction hash "${event.transaction.transactionHash}" (expected 64 hex characters).`,
      });
    }

    for (const account of event.accounts ?? []) {
      if (!isValidStellarPublicKey(account.publicKey)) {
        warnings.push({
          code: 'invalid_account_key',
          severity: 'warning',
          eventId: event.eventId || undefined,
          decisionId: event.decisionId || undefined,
          field: 'accounts.publicKey',
          message: `Event ${event.eventId || '(unnamed)'} references a non-standard Stellar Ed25519 public key "${account.publicKey}".`,
        });
      }
    }

    for (const asset of event.assets ?? []) {
      if (!asset.isNative && asset.issuer && !isValidStellarPublicKey(asset.issuer)) {
        warnings.push({
          code: 'invalid_asset',
          severity: 'warning',
          eventId: event.eventId || undefined,
          decisionId: event.decisionId || undefined,
          field: 'assets.issuer',
          message: `Event ${event.eventId || '(unnamed)'} references asset "${asset.code}" with an invalid issuer public key.`,
        });
      }
      if (!asset.isNative && !asset.issuer) {
        warnings.push({
          code: 'invalid_asset',
          severity: 'warning',
          eventId: event.eventId || undefined,
          decisionId: event.decisionId || undefined,
          field: 'assets.issuer',
          message: `Event ${event.eventId || '(unnamed)'} references non-native asset "${asset.code}" without an issuer; only weaker code-level correlation is possible.`,
        });
      }
    }

    if (isMalformed) {
      malformedEvents.push(event);
    } else {
      validEvents.push(event);
    }
  }

  return { validEvents, malformedEvents, warnings };
}

/**
 * Converts an ISSUE-540 LifecycleEvent into a ComplianceAuditEvent so existing
 * decision lifecycle histories can be searched and correlated directly.
 */
export function fromLifecycleEvent(event: LifecycleEvent): ComplianceAuditEvent {
  const metadata = event.metadata ?? {};
  const accounts: StellarAccountReference[] = [];
  if (metadata.accountPublicKey) {
    accounts.push({
      publicKey: metadata.accountPublicKey,
      role: (metadata.accountRole as StellarAccountReference['role']) ?? 'source',
    });
  }
  if (metadata.counterpartyPublicKey) {
    accounts.push({
      publicKey: metadata.counterpartyPublicKey,
      role: 'destination',
    });
  }

  const assets: StellarAssetReference[] = [];
  if (metadata.assetId) {
    assets.push(canonicalizeAsset(metadata.assetId));
  }

  const evidence: AuditEvidenceReference[] = (event.references?.evidence ?? []).map(
    (ref: EvidenceRevisionRef) => ({
      evidenceId: ref.evidenceId,
      revisionId: ref.revisionId,
    }),
  );

  const policy: PolicyVersionReference | undefined =
    metadata.policyId && metadata.policyVersion
      ? {
          policyId: metadata.policyId,
          version: metadata.policyVersion,
          ...(metadata.policyRuleSet ? { ruleSet: metadata.policyRuleSet } : {}),
        }
      : undefined;

  const isReviewEvent =
    event.type === 'evidence_review' ||
    event.type === 'human_approval' ||
    event.type === 'appeal_reconsideration';

  const approvalStatusFromState: ReviewerApprovalReference['approvalStatus'] =
    event.resultingState === 'approved'
      ? 'approved'
      : event.resultingState === 'rejected'
        ? 'rejected'
        : undefined;

  const reviewer: ReviewerApprovalReference | undefined = isReviewEvent
    ? {
        reviewerId: event.actorId,
        role:
          (metadata.reviewerRole as ReviewerApprovalReference['role']) ??
          (event.type === 'appeal_reconsideration' ? 'appeal_reviewer' : 'primary_reviewer'),
        approvalStatus:
          (metadata.approvalStatus as ReviewerApprovalReference['approvalStatus']) ??
          approvalStatusFromState,
        reviewedAt: event.timestamp,
      }
    : undefined;

  return {
    eventId: event.eventId,
    decisionId: event.decisionId,
    eventType: event.type,
    decisionState: event.resultingState,
    previousState: event.previousState,
    timestamp: event.timestamp,
    sequence: event.sequence,
    actorId: event.actorId,
    ...(event.references?.transactionHash
      ? {
          transaction: {
            transactionHash: event.references.transactionHash,
            ...(metadata.network ? { network: metadata.network } : {}),
            ...(metadata.operationType ? { operationType: metadata.operationType } : {}),
            ...(metadata.amount ? { amount: metadata.amount } : {}),
          },
        }
      : {}),
    ...(accounts.length > 0 ? { accounts } : {}),
    ...(assets.length > 0 ? { assets } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
    ...(policy ? { policy } : {}),
    ...(reviewer ? { reviewer } : {}),
    ...(event.references?.appealId ? { appealId: event.references.appealId } : {}),
    ...(metadata.remediationId ? { remediationId: metadata.remediationId } : {}),
    ...(event.references?.workflowId ? { workflowId: event.references.workflowId } : {}),
    ...(event.correctsEventId ? { correctsEventId: event.correctsEventId } : {}),
    ...(Object.keys(metadata).length > 0 ? { metadata: { ...metadata } } : {}),
  };
}

/**
 * Exports all events from an ISSUE-540 EventReader (such as LifecycleEventStore)
 * into ComplianceAuditEvent records.
 */
export function fromLifecycleReader(reader: EventReader): ComplianceAuditEvent[] {
  const result: ComplianceAuditEvent[] = [];
  for (const decisionId of reader.decisionIds()) {
    for (const event of reader.events(decisionId)) {
      result.push(fromLifecycleEvent(event));
    }
  }
  return sortAuditEvents(result);
}
