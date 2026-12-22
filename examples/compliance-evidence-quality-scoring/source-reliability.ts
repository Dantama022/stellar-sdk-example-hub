import { EvidenceQualityInput, SourceReliabilityClass } from './types';

export const SOURCE_RELIABILITY_BASE_SCORE: Record<SourceReliabilityClass, number> = {
  verified_on_chain_derived: 95,
  trusted_internal: 80,
  external_attested: 65,
  unverified: 35,
  degraded: 20,
};

export interface SourceProvenanceResult {
  score: number;
  reliabilityClass: SourceReliabilityClass;
  explanation: string;
}

export function assessSourceProvenance(input: EvidenceQualityInput): SourceProvenanceResult {
  const base = SOURCE_RELIABILITY_BASE_SCORE[input.sourceReliability];
  const provenanceSignals = [
    input.traceability?.sourceRecordId,
    input.traceability?.collectionMethod,
    input.traceability?.sourceEndpoint,
  ].filter((value) => typeof value === 'string' && value.trim().length > 0).length;
  const bonus = provenanceSignals * 2;
  const score = Math.min(100, base + bonus);
  return {
    score,
    reliabilityClass: input.sourceReliability,
    explanation:
      `Source '${input.source}' classified as ${input.sourceReliability} (base ${base}) ` +
      `with ${provenanceSignals}/3 provenance identifiers present (+${bonus})`,
  };
}
