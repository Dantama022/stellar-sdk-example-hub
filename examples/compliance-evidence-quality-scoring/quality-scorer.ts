import { assessCompleteness } from './completeness-assessor';
import { assessConsistency } from './consistency-assessor';
import { assessFreshness } from './freshness-assessor';
import { verifyIntegrity } from './integrity-verifier';
import { APPLICATION_ONLY_DISCLAIMER, QUALITY_RULE_VERSION, validateEvidenceQualityInput } from './quality-model';
import { assessRelevance, assessTraceability } from './relevance-traceability';
import { buildRecommendations, summarizeBatchAssessments } from './remediation-advisor';
import { assessSourceProvenance } from './source-reliability';
import {
  BatchQualitySummary,
  ConsistencyEvidence,
  DimensionScore,
  EvidenceQualityAssessment,
  EvidenceQualityInput,
  QualityAssessmentConfig,
  ReviewStatus,
} from './types';

export const DEFAULT_QUALITY_CONFIG: QualityAssessmentConfig = {
  ruleVersion: QUALITY_RULE_VERSION,
  assessedAt: '2026-12-21T13:00:00.000Z',
  weights: [
    { dimension: 'completeness', weight: 20, enabled: true },
    { dimension: 'freshness', weight: 15, enabled: true },
    { dimension: 'source_provenance', weight: 15, enabled: true },
    { dimension: 'integrity', weight: 20, enabled: true },
    { dimension: 'consistency', weight: 15, enabled: true },
    { dimension: 'relevance', weight: 5, enabled: true },
    { dimension: 'traceability', weight: 10, enabled: true },
  ],
  thresholds: {
    minAcceptScore: 80,
    minReviewScore: 60,
    warningScore: 75,
    maxFreshAgeMs: 15 * 60 * 1000,
    maxStaleAgeMs: 6 * 60 * 60 * 1000,
  },
};

function statusForScore(
  score: number,
  thresholds: QualityAssessmentConfig['thresholds'],
): DimensionScore['status'] {
  if (score >= thresholds.minAcceptScore) {
    return 'pass';
  }
  if (score >= thresholds.warningScore) {
    return 'warning';
  }
  return 'fail';
}

function determineReviewStatus(
  input: EvidenceQualityInput,
  score: number,
  config: QualityAssessmentConfig,
): { status: ReviewStatus; reasons: string[] } {
  const reasons: string[] = [];
  const { thresholds } = config;

  if (input.integrity.result === 'failed') {
    reasons.push('Integrity verification failed');
    return { status: 'rejected', reasons };
  }
  if (score < thresholds.minReviewScore) {
    reasons.push(`Quality score ${score.toFixed(1)} is below minimum review score ${thresholds.minReviewScore}`);
    return { status: 'rejected', reasons };
  }
  if (input.integrity.result === 'unavailable') {
    reasons.push('Integrity verification unavailable; pending verification');
    return { status: 'pending_verification', reasons };
  }
  if (input.consistency?.result === 'unverifiable') {
    reasons.push('Cross-source consistency could not be verified');
    return { status: 'pending_verification', reasons };
  }
  if (input.consistency?.result === 'inconsistent') {
    reasons.push('Cross-source consistency conflict detected');
    return { status: 'review_required', reasons };
  }
  if (!input.consistency || input.consistency.result === 'not_evaluated') {
    reasons.push('Cross-source consistency has not been evaluated');
    return { status: 'review_required', reasons };
  }
  if (score < thresholds.minAcceptScore) {
    reasons.push(`Quality score ${score.toFixed(1)} is below acceptance threshold ${thresholds.minAcceptScore}`);
    return { status: 'review_required', reasons };
  }
  reasons.push(`Quality score ${score.toFixed(1)} meets acceptance threshold ${thresholds.minAcceptScore}`);
  return { status: 'accepted', reasons };
}

export function assessEvidenceQuality(
  input: EvidenceQualityInput,
  config: QualityAssessmentConfig = DEFAULT_QUALITY_CONFIG,
): EvidenceQualityAssessment {
  validateEvidenceQualityInput(input);

  const completeness = assessCompleteness(input);
  const freshness = assessFreshness(input, config.thresholds, config.assessedAt);
  const provenance = assessSourceProvenance(input);
  const integrity = verifyIntegrity(input);
  const consistency = assessConsistency(input);
  const relevance = assessRelevance(input);
  const traceability = assessTraceability(input);

  const rawResults: Record<
    DimensionScore['dimension'],
    { score: number; explanation: string; missingFieldRefs: string[] }
  > = {
    completeness: {
      score: completeness.score,
      explanation:
        completeness.details.length > 0
          ? completeness.details.join('; ')
          : 'All required metadata fields are present',
      missingFieldRefs: completeness.missingFieldRefs,
    },
    freshness: { score: freshness.score, explanation: freshness.explanation, missingFieldRefs: [] },
    source_provenance: {
      score: provenance.score,
      explanation: provenance.explanation,
      missingFieldRefs: [],
    },
    integrity: { score: integrity.score, explanation: integrity.explanation, missingFieldRefs: [] },
    consistency: { score: consistency.score, explanation: consistency.explanation, missingFieldRefs: [] },
    relevance: { score: relevance.score, explanation: relevance.explanation, missingFieldRefs: [] },
    traceability,
  };

  const enabledWeights = config.weights.filter((w) => w.enabled && w.weight > 0);
  const totalWeight = enabledWeights.reduce((sum, w) => sum + w.weight, 0);
  if (totalWeight <= 0) {
    throw new Error('Quality assessment requires at least one enabled dimension with positive weight');
  }

  const dimensions: DimensionScore[] = enabledWeights.map((weight) => {
    const result = rawResults[weight.dimension];
    const status =
      weight.dimension === 'relevance' && !relevance.applicable
        ? 'not_applicable'
        : statusForScore(result.score, config.thresholds);
    return {
      dimension: weight.dimension,
      score: Math.round(result.score * 10) / 10,
      weight: weight.weight,
      weightedContribution: Math.round(((result.score * weight.weight) / totalWeight) * 100) / 100,
      status,
      explanation: result.explanation,
      missingFieldRefs: result.missingFieldRefs,
    };
  });

  const qualityScore = Math.round(dimensions.reduce((sum, d) => sum + d.weightedContribution, 0) * 10) / 10;
  const { status: reviewStatus, reasons: reviewReasons } = determineReviewStatus(input, qualityScore, config);
  const missingFieldRefs = Array.from(
    new Set([
      ...completeness.missingFieldRefs,
      ...traceability.missingFieldRefs,
    ]),
  ).sort();

  const assessment: EvidenceQualityAssessment = {
    assessmentId: `qa:${input.evidenceId}@${config.ruleVersion}`,
    evidenceId: input.evidenceId,
    category: input.category,
    source: input.source,
    sourceReliability: input.sourceReliability,
    qualityScore,
    assessedAt: config.assessedAt,
    assessmentRuleVersion: config.ruleVersion,
    reviewStatus,
    requiredMetadataFields: [...input.requiredMetadataFields],
    missingFieldRefs,
    integrityVerificationResult: integrity.result,
    consistencyVerificationResult: consistency.result,
    dimensions,
    reviewReasons,
    recommendations: [],
    applicationOnlyDisclaimer: APPLICATION_ONLY_DISCLAIMER,
  };
  assessment.recommendations = buildRecommendations(assessment);
  return assessment;
}

export function assessEvidenceBatch(
  inputs: EvidenceQualityInput[],
  config: QualityAssessmentConfig = DEFAULT_QUALITY_CONFIG,
): { assessments: EvidenceQualityAssessment[]; summary: BatchQualitySummary } {
  const assessments = inputs.map((input) => assessEvidenceQuality(input, config));
  return { assessments, summary: summarizeBatchAssessments(assessments, config) };
}

export function deriveConsistencyFromEvidence(
  inputs: EvidenceQualityInput[],
): Map<string, ConsistencyEvidence> {
  const groups = new Map<string, EvidenceQualityInput[]>();
  for (const input of inputs) {
    const key = input.relatedTransactionHash
      ? `tx:${input.relatedTransactionHash.toLowerCase()}`
      : input.relatedAccountRef
        ? `account:${input.relatedAccountRef.toUpperCase()}`
        : undefined;
    if (!key) {
      continue;
    }
    const list = groups.get(key) ?? [];
    list.push(input);
    groups.set(key, list);
  }

  const result = new Map<string, ConsistencyEvidence>();
  for (const group of groups.values()) {
    const sources = new Set(group.map((g) => g.source));
    if (sources.size < 2) {
      for (const input of group) {
        result.set(input.evidenceId, {
          result: 'not_evaluated',
          relatedEvidenceIds: group.filter((g) => g.evidenceId !== input.evidenceId).map((g) => g.evidenceId),
          note: 'No comparable evidence from a second source',
        });
      }
      continue;
    }
    const networks = new Set(group.map((g) => g.network).filter(Boolean));
    const outcomes = new Set(
      group.map((g) => g.metadata.successful).filter((v) => v !== undefined && v !== null),
    );
    const conflictingFields: string[] = [];
    if (networks.size > 1) {
      conflictingFields.push('network');
    }
    if (outcomes.size > 1) {
      conflictingFields.push('successful');
    }
    const consistencyResult = conflictingFields.length > 0 ? 'inconsistent' : 'consistent';
    for (const input of group) {
      result.set(input.evidenceId, {
        result: consistencyResult,
        relatedEvidenceIds: group
          .filter((g) => g.evidenceId !== input.evidenceId)
          .map((g) => g.evidenceId),
        conflictingFields: [...conflictingFields],
        note:
          conflictingFields.length > 0
            ? `Cross-source disagreement on ${conflictingFields.join(', ')}`
            : 'Related evidence agrees across sources',
      });
    }
  }
  return result;
}
