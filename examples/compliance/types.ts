/**
 * Shared models for the application-level compliance evidence retention examples
 * (ISSUE-520 policy conflict detection, ISSUE-521 policy impact assessment).
 *
 * All timestamps are UTC ISO strings. Retention requirements depend on applicable
 * legal and contractual obligations; nothing here is a Stellar ledger capability.
 */

export const APPLICATION_RETENTION_DISCLAIMER =
  'Application-level compliance workflow. Retention decisions do not reflect Stellar ledger state and depend on applicable legal and contractual obligations.';

export type PolicyStatus = 'draft' | 'active' | 'retired';

export type DeletionEligibility =
  | 'deletion_allowed'
  | 'deletion_requires_review'
  | 'deletion_prohibited';

export type LegalHoldInteraction =
  | 'overridden_by_legal_hold'
  | 'independent_of_legal_hold';

/** Reference to a Stellar transaction hash, account, or network the evidence relates to. */
export interface EvidenceReference {
  network: string;
  transactionHash?: string;
  accountRef?: string;
}

export interface PolicyScope {
  evidenceCategories: string[];
  networks?: string[];
  transactionRefs?: string[];
  accountRefs?: string[];
}

export interface RetentionPolicy {
  policyId: string;
  policyVersion: string;
  status: PolicyStatus;
  priority: number;
  scope: PolicyScope;
  /** Retention duration in days from the evidence collection timestamp. */
  retentionDurationDays: number;
  minRetentionDays?: number;
  maxRetentionDays?: number;
  deletionEligibility: DeletionEligibility;
  legalHoldInteraction: LegalHoldInteraction;
  effectiveFrom: string;
  effectiveTo?: string;
}

export interface LegalHold {
  holdId: string;
  active: boolean;
  description: string;
}

export interface EvidenceRecord {
  evidenceId: string;
  category: string;
  reference: EvidenceReference;
  collectedAt: string;
  assignedPolicyId?: string;
  assignedPolicyVersion?: string;
  expirationTimestamp?: string;
  legalHolds: LegalHold[];
  /** Immutable application-level history of policy assignments. */
  policyHistory?: PolicyAssignmentEvent[];
}

export interface PolicyAssignmentEvent {
  policyId: string;
  policyVersion: string;
  assignedAt: string;
  reason: string;
}
