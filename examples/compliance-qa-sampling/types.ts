export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ReviewRecordStatus = 'completed' | 'incomplete' | 'withdrawn' | 'invalidated';

export const RISK_INDICATORS = [
  'reviewerDisagreement',
  'policyConflict',
  'missingDocumentation',
  'previousQaFailure',
  'complexDecision',
] as const;
export type RiskIndicator = (typeof RISK_INDICATORS)[number];

/** A completed compliance evidence review as the sampling engine sees it (references only). */
export interface ReviewRecord {
  reviewId: string;
  evidenceId: string;
  reviewerId: string;
  category: string;
  outcome: string;
  policyId: string;
  policyVersion: string;
  riskClassification?: RiskLevel;
  completedAt: string;
  status: ReviewRecordStatus;
  /** Synthetic Stellar transaction hash the evidence relates to, if any. */
  transactionHash?: string;
  escalated?: boolean;
  disputed?: boolean;
  riskIndicators?: Partial<Record<RiskIndicator, boolean>>;
}

export interface ReviewDataSource {
  listReviews(): ReviewRecord[];
}

export interface PopulationCriteria {
  includeStatuses: ReviewRecordStatus[];
  categories?: string[];
  completedFrom?: string;
  completedTo?: string;
  requireRiskClassification: boolean;
}

export type PopulationGrouping = 'category' | 'outcome' | 'policyVersion' | 'risk';

export interface SamplingPopulation {
  criteria: PopulationCriteria;
  records: ReviewRecord[];
  totalEligible: number;
  excluded: { reviewId: string; reason: string }[];
  /** sha256 over sorted eligible review ids and their statuses. */
  fingerprint: string;
  groups: Record<PopulationGrouping, Record<string, number>>;
}

export type SamplingStrategy =
  'simple_random' | 'stratified' | 'risk_weighted' | 'targeted' | 'time_window';

export interface RiskWeights {
  classification: Record<RiskLevel, number>;
  indicators: Record<RiskIndicator, number>;
}

export interface SamplingConfig {
  runId: string;
  strategy: SamplingStrategy;
  /** Unsigned 32-bit integer seed; recorded with the run. */
  seed: number;
  /** Exactly one of sampleSize or proportion. */
  sampleSize?: number;
  proportion?: number;
  stratifyBy?: PopulationGrouping;
  riskWeights?: RiskWeights;
  /** Targeted sampling: which flags select a record. */
  targetFlags?: ('escalated' | 'disputed' | RiskIndicator)[];
  window?: { from: string; to: string };
}

export interface Selection {
  reviewId: string;
  rationale: string;
  stratum?: string;
  weight?: number;
}

export type QaTaskStatus = 'unassigned' | 'assigned' | 'completed';

export interface QaTaskEvent {
  sequence: number;
  at: string;
  actorId: string;
  action: 'created' | 'assigned' | 'reassigned' | 'completed';
  qaReviewerId?: string;
  reason: string;
}

export interface QaTask {
  taskId: string;
  runId: string;
  reviewId: string;
  originalReviewerId: string;
  qaReviewerId?: string;
  status: QaTaskStatus;
  events: QaTaskEvent[];
}

export interface SamplingRun {
  runId: string;
  strategy: SamplingStrategy;
  config: SamplingConfig;
  seed: number;
  population: Omit<SamplingPopulation, 'records'>;
  /** Reference-only index of the eligible population, for coverage reporting. */
  populationIndex: { reviewId: string; reviewerId: string; category: string; risk: string }[];
  requestedSize: number;
  selected: Selection[];
  notes: string[];
  executedAt: string;
  tasks: QaTask[];
}

export interface QaReviewer {
  reviewerId: string;
  team?: string;
}

export interface IndependenceRules {
  /** Forbid auditing one's own original decision. */
  requireIndependence: boolean;
  /** Forbid auditing a reviewer from the same team. */
  separateTeams: boolean;
  /** Extra pairs that may not audit each other: qa reviewer -> original reviewers. */
  conflicts: Record<string, string[]>;
  /** Team of each original reviewer, for `separateTeams`. */
  originalTeams: Record<string, string>;
}

export interface CoverageReport {
  runId: string;
  generatedAt: string;
  notice: string;
  strategy: SamplingStrategy;
  statisticallyRepresentative: boolean;
  totalEligible: number;
  totalSelected: number;
  coveragePct: number;
  byCategory: Record<string, { eligible: number; selected: number }>;
  byRisk: Record<string, { eligible: number; selected: number }>;
  byReviewer: Record<string, { eligible: number; selected: number }>;
  uncoveredGroups: string[];
  qaStatus: Record<QaTaskStatus, number>;
}
