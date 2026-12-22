export type QualityDimension =
  | 'completeness'
  | 'freshness'
  | 'source_provenance'
  | 'integrity'
  | 'consistency'
  | 'relevance'
  | 'traceability';

export type DimensionStatus = 'pass' | 'warning' | 'fail' | 'not_applicable';
export type SourceReliabilityClass =
  | 'verified_on_chain_derived'
  | 'trusted_internal'
  | 'external_attested'
  | 'unverified'
  | 'degraded';

export type IntegrityVerificationResult = 'verified' | 'failed' | 'unavailable' | 'not_applicable';
export type ConsistencyVerificationResult =
  | 'consistent'
  | 'inconsistent'
  | 'incomplete'
  | 'unverifiable'
  | 'not_evaluated';

export type ReviewStatus =
  | 'accepted'
  | 'review_required'
  | 'rejected'
  | 'pending_verification';

export type EvidenceCategory =
  | 'account_balance'
  | 'account_configuration'
  | 'transaction_record'
  | 'transaction_operation_result'
  | 'asset_metadata'
  | 'trustline_authorization'
  | 'soroban_contract_state'
  | 'contract_invocation_result'
  | 'compliance_evaluation_record';

export interface IntegrityEvidence {
  result: IntegrityVerificationResult;
  expectedHash?: string;
  actualHash?: string;
  reason?: string;
}

export interface ConsistencyEvidence {
  result: ConsistencyVerificationResult;
  relatedEvidenceIds: string[];
  conflictingFields?: string[];
  note?: string;
}

export interface RelevanceContext {
  workflowId?: string;
  requiredCategories?: EvidenceCategory[];
  tags?: string[];
}

export interface TraceabilityContext {
  sourceRecordId?: string;
  collectionMethod?: string;
  sourceEndpoint?: string;
  retrievalContext?: Record<string, unknown>;
}

export interface EvidenceQualityInput {
  evidenceId: string;
  category: EvidenceCategory;
  source: string;
  sourceReliability: SourceReliabilityClass;
  createdAt: string;
  observedAt: string;
  retrievedAt: string;
  network?: string;
  relatedTransactionHash?: string;
  relatedAccountRef?: string;
  requiredMetadataFields: string[];
  metadata: Record<string, unknown>;
  integrity: IntegrityEvidence;
  consistency?: ConsistencyEvidence;
  relevance?: RelevanceContext;
  traceability?: TraceabilityContext;
}

export interface DimensionWeight {
  dimension: QualityDimension;
  weight: number;
  enabled: boolean;
}

export interface QualityThresholds {
  minAcceptScore: number;
  minReviewScore: number;
  warningScore: number;
  maxFreshAgeMs: number;
  maxStaleAgeMs: number;
  categoryFreshnessOverrides?: Partial<
    Record<EvidenceCategory, { maxFreshAgeMs: number; maxStaleAgeMs: number }>
  >;
}

export interface QualityAssessmentConfig {
  ruleVersion: string;
  assessedAt: string;
  weights: DimensionWeight[];
  thresholds: QualityThresholds;
}

export interface DimensionScore {
  dimension: QualityDimension;
  score: number;
  weight: number;
  weightedContribution: number;
  status: DimensionStatus;
  explanation: string;
  missingFieldRefs: string[];
}

export interface RemediationRecommendation {
  dimension: QualityDimension;
  priority: 'high' | 'medium' | 'low';
  action: string;
  requiresHumanReview: boolean;
}

export interface EvidenceQualityAssessment {
  assessmentId: string;
  evidenceId: string;
  category: EvidenceCategory;
  source: string;
  sourceReliability: SourceReliabilityClass;
  qualityScore: number;
  assessedAt: string;
  assessmentRuleVersion: string;
  reviewStatus: ReviewStatus;
  requiredMetadataFields: string[];
  missingFieldRefs: string[];
  integrityVerificationResult: IntegrityVerificationResult;
  consistencyVerificationResult: ConsistencyVerificationResult;
  dimensions: DimensionScore[];
  reviewReasons: string[];
  recommendations: RemediationRecommendation[];
  applicationOnlyDisclaimer: string;
}

export interface BatchQualitySummary {
  assessedAt: string;
  assessmentRuleVersion: string;
  totalRecords: number;
  averageScore: number;
  byReviewStatus: Record<ReviewStatus, number>;
  bySourceReliability: Record<SourceReliabilityClass, number>;
  recordsRequiringReview: string[];
  commonMissingFields: Array<{ field: string; count: number }>;
  recommendations: RemediationRecommendation[];
}
