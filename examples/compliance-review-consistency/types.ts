export const REVIEW_OUTCOMES = [
  'approved_for_retention',
  'recommended_for_archival',
  'additional_information_required',
  'escalated_for_specialist',
  'rejected_invalid',
] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export type ReviewStatus = 'completed' | 'draft' | 'withdrawn';

export interface ReviewDecision {
  reviewId: string;
  evidenceId: string;
  reviewerId: string;
  outcome: ReviewOutcome;
  category: string;
  decidedAt: string;
  policyId: string;
  policyVersion: string;
  rationale: string;
  /** Optional 0-1 certainty, when the review process captures one. */
  confidence?: number;
  supportingEvidenceRefs: string[];
  status: ReviewStatus;
  /** Reviewer's assessment of whether the evidence record is complete. */
  evidenceComplete?: boolean;
}

export interface ComparisonCriteria {
  /** `evidence`: same evidence record. `category`: similar evidence in one category. */
  groupBy: 'evidence' | 'category';
  /** Split groups by policy version so only like-for-like decisions are compared. */
  samePolicyVersionOnly: boolean;
  minRationaleLength: number;
  requireSupportingRefs: boolean;
  /** Category with at least this many disagreeing groups is flagged as recurring. */
  recurringThreshold: number;
  /** Comparable groups needed before percentage metrics are reported. */
  minComparableGroups: number;
  /** Paired items needed before Cohen's kappa is computed. */
  minKappaPairs: number;
  /** Disagreement rate (0-1) above which a category is flagged as high-disagreement. */
  highDisagreementRate: number;
}

export interface ExcludedDecision {
  reviewId: string;
  reason: string;
}

export interface ComparisonGroup {
  groupKey: string;
  category: string;
  evidenceIds: string[];
  policyVersions: string[];
  mixedPolicyVersions: boolean;
  decisions: ReviewDecision[];
}

export interface GroupingResult {
  criteria: ComparisonCriteria;
  groups: ComparisonGroup[];
  excluded: ExcludedDecision[];
}

export type DisagreementType =
  | 'outcome_conflict'
  | 'retention_conflict'
  | 'completeness_conflict'
  | 'policy_version_mismatch'
  | 'insufficient_rationale'
  | 'recurring_category_disagreement';

export interface Disagreement {
  disagreementId: string;
  type: DisagreementType;
  groupKey: string;
  category: string;
  reviewIds: string[];
  reviewerIds: string[];
  policyVersions: string[];
  explanation: string;
}

export interface RateBreakdown {
  comparableGroups: number;
  agreementPct?: number;
}

export interface AgreementMetrics {
  status: 'ok' | 'insufficient_sample';
  notes: string[];
  totalComparableGroups: number;
  totalComparableReviews: number;
  /** Share of comparable groups where every decision has the same outcome. */
  exactAgreementPct?: number;
  disagreementFrequencyPct?: number;
  /** Share of a reviewer's pairwise comparisons that matched the other reviewer. */
  reviewerAgreement: Record<string, { comparisons: number; agreementPct?: number }>;
  outcomeDistribution: Record<ReviewOutcome, number>;
  byCategory: Record<string, RateBreakdown>;
  byPolicyVersion: Record<string, RateBreakdown>;
}

export interface KappaResult {
  status: 'ok' | 'insufficient_sample' | 'degenerate' | 'incompatible';
  reviewerA: string;
  reviewerB: string;
  pairs: number;
  excludedPairs: number;
  observedAgreement?: number;
  expectedAgreement?: number;
  kappa?: number;
  reason: string;
}

export type CaseStatus = 'open' | 'assigned' | 'resolved' | 'closed';

export interface AdjudicationDecision {
  adjudicatorId: string;
  outcome: ReviewOutcome;
  rationale: string;
  confirmedReviewIds: string[];
  overriddenReviewIds: string[];
  overrideReason: string;
  decidedAt: string;
}

export interface AdjudicationEvent {
  sequence: number;
  at: string;
  actorId: string;
  action: 'flagged' | 'assigned' | 'decided' | 'closed';
  details: string;
}

export interface AdjudicationCase {
  caseId: string;
  disagreementId: string;
  reviewIds: string[];
  status: CaseStatus;
  adjudicatorId?: string;
  decision?: AdjudicationDecision;
  events: AdjudicationEvent[];
}

export interface CategoryConsistency {
  category: string;
  comparableGroups: number;
  disagreeingGroups: number;
  disagreementRate: number;
  highDisagreement: boolean;
  reviewersInvolved: string[];
  /** Interpretation hint only; never a judgement about an individual's competence. */
  pattern: 'none' | 'possible_policy_ambiguity' | 'concentrated_on_one_reviewer' | 'mixed';
  concentratedReviewerId?: string;
}

export interface ConsistencyReport {
  generatedAt: string;
  notice: string;
  scope: { criteria: ComparisonCriteria; groups: number; excluded: ExcludedDecision[] };
  evidenceIds: string[];
  reviewIds: string[];
  reviewerIds: string[];
  policyVersions: string[];
  metrics: AgreementMetrics;
  kappa: KappaResult[];
  disagreements: Disagreement[];
  consistency: CategoryConsistency[];
  originalDecisions: ReviewDecision[];
  adjudications: AdjudicationCase[];
  unresolvedCaseIds: string[];
  unflaggedDisagreementIds: string[];
}
