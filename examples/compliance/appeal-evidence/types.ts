/**
 * Models for appeal evidence assessment (ISSUE-538).
 *
 * The assessment supports a human reviewer. It never approves or rejects an appeal,
 * and no result here is proof that evidence is authentic.
 */
import { Appeal, AppealGround, ReviewDecision } from '../appeals/types';

export interface EvidenceClaim {
  field: string;
  value: string;
}

export interface Provenance {
  submittedBy?: string;
  sourceSystem?: string;
  collectionMethod?: string;
}

/** Evidence exactly as submitted. Normalised values are kept separately. */
export interface AssessableEvidence {
  evidenceId: string;
  revisionId: string;
  supersedesRevisionId?: string;
  sourceRef?: string;
  evidenceType: string;
  transactionHash?: string;
  accountId?: string;
  network?: string;
  collectedAt?: string;
  provenance?: Provenance;
  claims: EvidenceClaim[];
  addressesGrounds: AppealGround[];
  addressesConcernIds: string[];
}

export interface ReviewerConcern {
  concernId: string;
  description: string;
  /** Claim fields that bear on this concern. */
  claimFields: string[];
}

export interface AssessmentInput {
  appeal: Appeal;
  decision: ReviewDecision;
  concerns: ReviewerConcern[];
  originalEvidence: AssessableEvidence[];
  appealEvidence: AssessableEvidence[];
}

export interface NormalizationIssue {
  field: string;
  code: string;
}

export interface NormalizedEvidence {
  submitted: AssessableEvidence;
  origin: 'original' | 'appeal';
  transactionHash: string | null;
  accountId: string | null;
  network: string | null;
  collectedAt: string | null;
  issues: NormalizationIssue[];
}

export type TransactionObservation =
  | { status: 'found'; sourceAccount: string; successful: boolean; ledger: number }
  | { status: 'not_found' }
  | { status: 'unavailable' };

/** Injected, read-only source of network facts. */
export interface NetworkObservationSource {
  lookupTransaction(network: string, hash: string): Promise<TransactionObservation>;
}

export type VerificationState =
  | 'matches_network_observation'
  | 'contradicted_by_network_observation'
  | 'not_found_on_network'
  | 'observation_unavailable'
  | 'not_independently_verifiable';

export interface ClaimBasis {
  field: string;
  basis: 'network_observed' | 'externally_supplied';
  matches?: boolean;
}

export interface ReliabilityResult {
  evidenceKey: string;
  verification: VerificationState;
  claims: ClaimBasis[];
  flags: Array<{ code: string; explanation: string }>;
  requiresManualReview: boolean;
}

export type ComparisonKind =
  'new' | 'corrected' | 'duplicate' | 'contradictory' | 'revision_conflict';

export interface FieldDifference {
  field: string;
  before: string | null;
  after: string | null;
}

export interface EvidenceComparison {
  evidenceKey: string;
  kinds: ComparisonKind[];
  relatedKeys: string[];
  differences: FieldDifference[];
  explanation: string;
}

export type CriterionId =
  | 'ground_relevance'
  | 'completeness'
  | 'source_traceability'
  | 'network_consistency'
  | 'freshness'
  | 'disputed_finding'
  | 'reviewer_concerns';

export interface AssessmentConfig {
  criteria: CriterionId[];
  requiredFields: Array<
    'sourceRef' | 'transactionHash' | 'accountId' | 'network' | 'collectedAt' | 'provenance'
  >;
  maxAgeDays: number;
  trustedSourceSystems: string[];
  /** Claim fields whose values are masked in reports. */
  sensitiveClaimFields: string[];
}

export interface CriterionResult {
  criterion: CriterionId;
  result: 'met' | 'not_met' | 'inconclusive';
  explanation: string;
}

export interface EvidenceAssessment {
  evidenceKey: string;
  results: CriterionResult[];
  requiresManualReview: boolean;
}
