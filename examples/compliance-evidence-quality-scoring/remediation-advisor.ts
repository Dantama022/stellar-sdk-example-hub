import {
  BatchQualitySummary,
  EvidenceQualityAssessment,
  QualityAssessmentConfig,
  QualityDimension,
  RemediationRecommendation,
  ReviewStatus,
  SourceReliabilityClass,
} from './types';

const ACTIONS: Record<QualityDimension, { action: string; priority: RemediationRecommendation['priority']; human: boolean }> = {
  completeness: {
    action: 'Retrieve the missing or explicitly null required metadata fields from the source system',
    priority: 'high',
    human: false,
  },
  freshness: {
    action: 'Re-fetch up-to-date evidence before using it in compliance decisions; do not treat age as a value conflict',
    priority: 'high',
    human: false,
  },
  source_provenance: {
    action: 'Verify source reliability classification and corroborate with an independent source',
    priority: 'medium',
    human: true,
  },
  integrity: {
    action: 'Re-run integrity verification or quarantine evidence with failed or unverifiable hashes',
    priority: 'high',
    human: true,
  },
  consistency: {
    action: 'Reconcile conflicting source values with explicit reviewer decision; preserve all source observations',
    priority: 'high',
    human: true,
  },
  relevance: {
    action: 'Confirm whether this evidence category is in scope for the transaction compliance workflow',
    priority: 'low',
    human: true,
  },
  traceability: {
    action: 'Record source record identifier, collection method, and endpoint to restore the audit chain',
    priority: 'medium',
    human: false,
  },
};

export function buildRecommendations(
  assessment: EvidenceQualityAssessment,
): RemediationRecommendation[] {
  const recommendations: RemediationRecommendation[] = [];
  for (const dimension of assessment.dimensions) {
    if (dimension.status === 'fail' || dimension.status === 'warning') {
      const template = ACTIONS[dimension.dimension];
      recommendations.push({
        dimension: dimension.dimension,
        priority: dimension.status === 'fail' ? template.priority : 'low',
        action: template.action,
        requiresHumanReview: template.human,
      });
    }
  }
  if (assessment.reviewStatus === 'rejected' || assessment.reviewStatus === 'pending_verification') {
    recommendations.push({
      dimension: 'integrity',
      priority: 'high',
      action: 'Escalate to a compliance reviewer before using this record in a policy decision',
      requiresHumanReview: true,
    });
  }
  return recommendations;
}

export function summarizeBatchAssessments(
  assessments: EvidenceQualityAssessment[],
  config: QualityAssessmentConfig,
): BatchQualitySummary {
  const byReviewStatus: Record<ReviewStatus, number> = {
    accepted: 0,
    review_required: 0,
    rejected: 0,
    pending_verification: 0,
  };
  const bySourceReliability: Record<SourceReliabilityClass, number> = {
    verified_on_chain_derived: 0,
    trusted_internal: 0,
    external_attested: 0,
    unverified: 0,
    degraded: 0,
  };
  const fieldCounts = new Map<string, number>();
  const recommendations: RemediationRecommendation[] = [];

  for (const assessment of assessments) {
    byReviewStatus[assessment.reviewStatus] += 1;
    bySourceReliability[assessment.sourceReliability] += 1;
    for (const field of assessment.missingFieldRefs) {
      const key = field.split('.').pop() ?? field;
      fieldCounts.set(key, (fieldCounts.get(key) ?? 0) + 1);
    }
    recommendations.push(...assessment.recommendations);
  }

  const averageScore =
    assessments.length > 0
      ? Math.round(
          (assessments.reduce((sum, a) => sum + a.qualityScore, 0) / assessments.length) * 10,
        ) / 10
      : 0;

  return {
    assessedAt: config.assessedAt,
    assessmentRuleVersion: config.ruleVersion,
    totalRecords: assessments.length,
    averageScore,
    byReviewStatus,
    bySourceReliability,
    recordsRequiringReview: assessments
      .filter((a) => a.reviewStatus !== 'accepted')
      .map((a) => a.evidenceId),
    commonMissingFields: Array.from(fieldCounts.entries())
      .map(([field, count]) => ({ field, count }))
      .sort((a, b) => b.count - a.count || a.field.localeCompare(b.field)),
    recommendations,
  };
}
