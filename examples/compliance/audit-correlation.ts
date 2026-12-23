/**
 * ISSUE-541: Audit correlation models and core helpers.
 * Application-level only; no Stellar network access.
 */

export type CorrelationRelationship =
  | 'shared_transaction'
  | 'shared_account'
  | 'shared_asset'
  | 'shared_evidence'
  | 'shared_policy_version'
  | 'shared_reviewer'
  | 'related_appeal'
  | 'related_remediation';

export interface StellarTransactionReference {
  network: string;
  transactionHash: string;
  ledger?: number;
}

export interface AccountReference {
  publicKey: string;
  network?: string;
}

export interface AssetReference {
  code: string; // e.g. XLM or CODE:ISSUER
  issuer?: string;
  network?: string;
}

export interface EvidenceReferenceLink {
  evidenceId: string;
  kind?: string;
}

export interface PolicyVersionReference {
  policyId: string;
  policyVersion: string;
}

export interface ReviewerReference {
  reviewerId: string;
  role?: string;
}

export interface ApprovalReference {
  approvalId: string;
  reviewerId: string;
  decision: 'approved' | 'rejected' | 'pending';
  timestamp: string;
}

export interface ComplianceDecisionReference {
  decisionId: string;
  outcome: 'approved' | 'rejected' | 'pending' | 'appealed' | 'remediated' | 'unknown';
  state?: string;
  timestamp: string;
  transaction?: StellarTransactionReference;
  accounts: AccountReference[];
  assets: AssetReference[];
  evidence: EvidenceReferenceLink[];
  policy?: PolicyVersionReference;
  reviewers: ReviewerReference[];
  approvals: ApprovalReference[];
  appealId?: string;
  remediationId?: string;
  metadata?: Record<string, string>;
}

export interface AuditEventRecord {
  eventId: string;
  decisionId: string;
  eventType: string;
  state?: string;
  timestamp: string;
  actorId?: string;
  transaction?: StellarTransactionReference;
  accounts?: AccountReference[];
  assets?: AssetReference[];
  evidence?: EvidenceReferenceLink[];
  policy?: PolicyVersionReference;
  appealId?: string;
  remediationId?: string;
  metadata?: Record<string, string>;
}

export interface CorrelationMatch {
  field: string;
  value: string;
  matchType: 'exact_identifier' | 'metadata';
}

export interface CorrelationResult {
  relationship: CorrelationRelationship;
  sourceDecisionId: string;
  targetDecisionId: string;
  matches: CorrelationMatch[];
  explanation: string;
  sourceEventIds: string[];
  confidence: 'exact' | 'contextual';
}

export interface AuditDataset {
  decisions: ComplianceDecisionReference[];
  events: AuditEventRecord[];
}

export function normalizeHash(hash: string): string {
  return hash.trim().toLowerCase();
}

export function normalizeAccount(key: string): string {
  return key.trim();
}

export function assetKey(asset: AssetReference): string {
  const issuer = asset.issuer ? asset.issuer.trim() : '';
  const code = asset.code.trim();
  const net = asset.network ? asset.network.trim() : '';
  return `${net}|${code}|${issuer}`;
}

export function decisionEventIds(dataset: AuditDataset, decisionId: string): string[] {
  return dataset.events.filter((e) => e.decisionId === decisionId).map((e) => e.eventId).sort();
}

export function buildCorrelation(
  relationship: CorrelationRelationship,
  sourceDecisionId: string,
  targetDecisionId: string,
  matches: CorrelationMatch[],
  sourceEventIds: string[],
): CorrelationResult {
  const [a, b] = [sourceDecisionId, targetDecisionId].sort();
  const matchDesc = matches.map((m) => `${m.field}=${m.value} (${m.matchType})`).join('; ');
  return {
    relationship,
    sourceDecisionId: a,
    targetDecisionId: b,
    matches,
    explanation: `Decisions ${a} and ${b} are related by ${relationship} via ${matchDesc}.`,
    sourceEventIds: Array.from(new Set(sourceEventIds)).sort(),
    confidence: matches.every((m) => m.matchType === 'exact_identifier') ? 'exact' : 'contextual',
  };
}
