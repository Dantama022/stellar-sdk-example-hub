import { ConsistencyVerificationResult, EvidenceQualityInput } from './types';

export interface ConsistencyResult {
  result: ConsistencyVerificationResult;
  score: number;
  explanation: string;
}

const CONSISTENCY_SCORES: Record<ConsistencyVerificationResult, number> = {
  consistent: 100,
  unverifiable: 60,
  incomplete: 50,
  not_evaluated: 50,
  inconsistent: 0,
};

export function assessConsistency(input: EvidenceQualityInput): ConsistencyResult {
  const consistency = input.consistency;
  if (!consistency) {
    return {
      result: 'not_evaluated',
      score: CONSISTENCY_SCORES.not_evaluated,
      explanation: 'No cross-source consistency evaluation supplied for this evidence',
    };
  }
  const score = CONSISTENCY_SCORES[consistency.result];
  const details = [
    consistency.note ?? `Cross-source consistency result: ${consistency.result}`,
    `related evidence: ${consistency.relatedEvidenceIds.length} record(s)`,
  ];
  if (consistency.conflictingFields && consistency.conflictingFields.length > 0) {
    details.push(`conflicting fields: ${consistency.conflictingFields.join(', ')}`);
  }
  return { result: consistency.result, score, explanation: details.join('; ') };
}
