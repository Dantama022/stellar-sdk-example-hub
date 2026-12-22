import { EvidenceQualityInput } from './types';

export interface RelevanceResult {
  score: number;
  applicable: boolean;
  explanation: string;
}

export interface TraceabilityResult {
  score: number;
  missingFieldRefs: string[];
  explanation: string;
}

export function assessRelevance(input: EvidenceQualityInput): RelevanceResult {
  const required = input.relevance?.requiredCategories;
  if (!required || required.length === 0) {
    return {
      score: 100,
      applicable: false,
      explanation: 'No workflow category requirements configured; relevance not restricted',
    };
  }
  const relevant = required.includes(input.category);
  return {
    score: relevant ? 100 : 25,
    applicable: true,
    explanation: relevant
      ? `Category ${input.category} matches workflow requirements (${required.join(', ')})`
      : `Category ${input.category} is outside required workflow categories (${required.join(', ')})`,
  };
}

export function assessTraceability(input: EvidenceQualityInput): TraceabilityResult {
  const trace = input.traceability ?? {};
  const checks: Array<{ label: string; present: boolean }> = [
    { label: 'sourceRecordId', present: !!trace.sourceRecordId },
    { label: 'collectionMethod', present: !!trace.collectionMethod },
    {
      label: 'sourceEndpoint',
      present: !!trace.sourceEndpoint || Object.keys(trace.retrievalContext ?? {}).length > 0,
    },
    { label: 'timestamps', present: !!input.createdAt && !!input.observedAt && !!input.retrievedAt },
  ];
  const presentCount = checks.filter((c) => c.present).length;
  const missingFieldRefs = checks
    .filter((c) => !c.present)
    .map((c) => `${input.evidenceId}.traceability.${c.label}`);
  return {
    score: (presentCount / checks.length) * 100,
    missingFieldRefs,
    explanation: `${presentCount}/${checks.length} traceability signals present` +
      (missingFieldRefs.length > 0 ? `; missing: ${missingFieldRefs.map((f) => f.split('.').pop()).join(', ')}` : ''),
  };
}
