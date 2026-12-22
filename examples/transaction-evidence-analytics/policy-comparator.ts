import { validatePolicyIdentifier } from './analytics-model';
import { deduplicateEvidence } from './evidence-aggregator';
import {
  EvidenceRecord,
  PolicyIdentifier,
  PolicyTransitionPoint,
  PolicyVersionComparison,
  PolicyVersionMetrics,
} from './types';

export const POLICY_COMPARISON_DISCLAIMER =
  'Observed statistical differences between policy versions reflect application-level evaluation records only and do not prove policy correctness, regulatory compliance, or Stellar ledger execution.';

function computePolicyMetrics(
  records: EvidenceRecord[],
  policy: PolicyIdentifier,
): PolicyVersionMetrics {
  const matching = records.filter(
    (r) => r.policyId === policy.policyId && r.policyVersion === policy.version,
  );
  if (matching.length === 0) {
    return {
      policy,
      sampleSize: 0,
      workflowCount: 0,
      approvalRate: null,
      rejectionRate: null,
      manualReviewRate: null,
      indeterminateRate: null,
      evidenceCompletenessRate: null,
      firstSeenAt: null,
      lastSeenAt: null,
      environments: [],
      workflowTypes: [],
      sourceEvidenceIds: [],
    };
  }

  const evaluated = matching.filter((r) => r.evaluationOutcome !== undefined);
  const pct = (n: number, d: number) => (d === 0 ? null : Number(((n / d) * 100).toFixed(2)));
  const approved = evaluated.filter((r) => r.evaluationOutcome === 'approved').length;
  const rejected = evaluated.filter((r) => r.evaluationOutcome === 'rejected').length;
  const manual = evaluated.filter((r) => r.evaluationOutcome === 'manual_review').length;
  const indeterminate = evaluated.filter((r) => r.evaluationOutcome === 'indeterminate').length;
  const completenessSum = matching.reduce((s, r) => s + r.completenessScore, 0);
  const sortedTimestamps = matching.map((r) => r.timestamp).sort((a, b) => a.localeCompare(b));

  return {
    policy,
    sampleSize: matching.length,
    workflowCount: new Set(matching.map((r) => r.workflowId)).size,
    approvalRate: pct(approved, evaluated.length),
    rejectionRate: pct(rejected, evaluated.length),
    manualReviewRate: pct(manual, evaluated.length),
    indeterminateRate: pct(indeterminate, evaluated.length),
    evidenceCompletenessRate: Number(((completenessSum / matching.length) * 100).toFixed(2)),
    firstSeenAt: sortedTimestamps[0],
    lastSeenAt: sortedTimestamps[sortedTimestamps.length - 1],
    environments: Array.from(new Set(matching.map((r) => r.environment))).sort(),
    workflowTypes: Array.from(new Set(matching.map((r) => r.workflowType))).sort(),
    sourceEvidenceIds: matching.map((r) => r.evidenceId),
  };
}

export function findPolicyTransitionPoints(records: EvidenceRecord[]): PolicyTransitionPoint[] {
  const { unique } = deduplicateEvidence(records);
  const byPolicyAndEnv = new Map<string, EvidenceRecord[]>();

  for (const r of unique) {
    const key = `${r.policyId}::${r.environment}`;
    const list = byPolicyAndEnv.get(key);
    if (list) list.push(r);
    else byPolicyAndEnv.set(key, [r]);
  }

  const transitions: PolicyTransitionPoint[] = [];
  for (const group of byPolicyAndEnv.values()) {
    const sorted = [...group].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev.policyVersion !== curr.policyVersion) {
        transitions.push({
          timestamp: curr.timestamp,
          fromPolicy: { policyId: prev.policyId, version: prev.policyVersion },
          toPolicy: { policyId: curr.policyId, version: curr.policyVersion },
          environment: curr.environment,
        });
      }
    }
  }

  return transitions.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function diffRate(target: number | null, base: number | null): number | null {
  if (target === null || base === null) return null;
  return Number((target - base).toFixed(2));
}

export function comparePolicyVersions(
  rawRecords: EvidenceRecord[],
  basePolicy: PolicyIdentifier,
  targetPolicy: PolicyIdentifier,
  options: { minComparableSampleSize?: number } = {},
): PolicyVersionComparison {
  validatePolicyIdentifier(basePolicy);
  validatePolicyIdentifier(targetPolicy);

  const minSample = options.minComparableSampleSize ?? 5;
  const { unique } = deduplicateEvidence(rawRecords);
  const baseMetrics = computePolicyMetrics(unique, basePolicy);
  const targetMetrics = computePolicyMetrics(unique, targetPolicy);

  const warnings: string[] = [];
  if (baseMetrics.sampleSize < minSample || targetMetrics.sampleSize < minSample) {
    warnings.push(
      `Insufficient sample size for reliable comparison (base=${baseMetrics.sampleSize}, target=${targetMetrics.sampleSize}, minimum=${minSample}).`,
    );
  }
  if (
    baseMetrics.sampleSize > 0 &&
    targetMetrics.sampleSize > 0 &&
    baseMetrics.environments.join(',') !== targetMetrics.environments.join(',')
  ) {
    warnings.push(
      `Environments differ between versions (base=[${baseMetrics.environments.join(', ')}], target=[${targetMetrics.environments.join(', ')}]).`,
    );
  }
  if (
    baseMetrics.evidenceCompletenessRate !== null &&
    targetMetrics.evidenceCompletenessRate !== null &&
    Math.abs(baseMetrics.evidenceCompletenessRate - targetMetrics.evidenceCompletenessRate) >= 15
  ) {
    warnings.push(
      `Evidence completeness differs substantially (${baseMetrics.evidenceCompletenessRate}% vs ${targetMetrics.evidenceCompletenessRate}%).`,
    );
  }

  const transitionPoints = findPolicyTransitionPoints(unique).filter(
    (t) =>
      t.fromPolicy.policyId === basePolicy.policyId &&
      t.toPolicy.policyId === targetPolicy.policyId,
  );

  return {
    basePolicy: baseMetrics,
    targetPolicy: targetMetrics,
    deltas: {
      approvalRateDelta: diffRate(targetMetrics.approvalRate, baseMetrics.approvalRate),
      rejectionRateDelta: diffRate(targetMetrics.rejectionRate, baseMetrics.rejectionRate),
      manualReviewRateDelta: diffRate(
        targetMetrics.manualReviewRate,
        baseMetrics.manualReviewRate,
      ),
      indeterminateRateDelta: diffRate(
        targetMetrics.indeterminateRate,
        baseMetrics.indeterminateRate,
      ),
      evidenceCompletenessDelta: diffRate(
        targetMetrics.evidenceCompletenessRate,
        baseMetrics.evidenceCompletenessRate,
      ),
    },
    comparable: warnings.length === 0,
    comparabilityWarnings: warnings,
    transitionPoints,
    interpretationDisclaimer: POLICY_COMPARISON_DISCLAIMER,
  };
}
