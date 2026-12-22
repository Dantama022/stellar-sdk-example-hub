import { evidenceKey } from './appeal-evidence-normalizer';
import {
  AssessmentConfig,
  AssessmentInput,
  CriterionId,
  CriterionResult,
  EvidenceAssessment,
  NormalizedEvidence,
  ReliabilityResult,
} from './types';

interface Context {
  record: NormalizedEvidence;
  reliability: ReliabilityResult;
  input: AssessmentInput;
  config: AssessmentConfig;
  asOf: string;
}

type Outcome = Omit<CriterionResult, 'criterion'>;

const met = (explanation: string): Outcome => ({ result: 'met', explanation });
const notMet = (explanation: string): Outcome => ({ result: 'not_met', explanation });
const unsure = (explanation: string): Outcome => ({ result: 'inconclusive', explanation });

const ASSESSORS: Record<CriterionId, (c: Context) => Outcome> = {
  ground_relevance: ({ record, input }) => {
    const shared = record.submitted.addressesGrounds.filter((g) =>
      input.appeal.grounds.includes(g),
    );
    return shared.length
      ? met(`Submitted as addressing: ${shared.join(', ')}.`)
      : notMet('Not linked to any ground of this appeal.');
  },
  completeness: ({ record, config }) => {
    const missing = config.requiredFields.filter((f) => record.submitted[f] === undefined);
    if (missing.length) return notMet(`Missing: ${missing.join(', ')}.`);
    return record.issues.length
      ? unsure('Required fields are present but some are malformed.')
      : met('All required fields are present and well formed.');
  },
  source_traceability: ({ record }) => {
    const p = record.submitted.provenance;
    if (!record.submitted.sourceRef) return notMet('No source reference.');
    return p?.sourceSystem && p.collectionMethod
      ? met(`Traceable to ${p.sourceSystem}.`)
      : unsure('Has a source reference but incomplete provenance.');
  },
  network_consistency: ({ reliability }) => {
    switch (reliability.verification) {
      case 'matches_network_observation':
        return met('Network-observable claims match; other claims remain unverified.');
      case 'contradicted_by_network_observation':
        return notMet('A claim disagrees with the network observation.');
      default:
        return unsure(`Not confirmed: ${reliability.verification}.`);
    }
  },
  freshness: ({ record, config, asOf }) => {
    if (!record.collectedAt) return unsure('No usable collection timestamp.');
    const age = (Date.parse(asOf) - Date.parse(record.collectedAt)) / 86_400_000;
    if (age < 0) return unsure('Collection timestamp is after the assessment time.');
    return age <= config.maxAgeDays
      ? met(`Collected within ${config.maxAgeDays} days.`)
      : notMet(`Older than ${config.maxAgeDays} days.`);
  },
  disputed_finding: ({ record, input }) => {
    const disputed = new Set(input.concerns.flatMap((c) => c.claimFields));
    if (disputed.size === 0) return unsure('No disputed claim fields were recorded.');
    const hits = record.submitted.claims.filter((c) => disputed.has(c.field)).map((c) => c.field);
    return hits.length
      ? met(`Makes claims about: ${hits.join(', ')}.`)
      : notMet('Makes no claim about a disputed field.');
  },
  reviewer_concerns: ({ record, input }) => {
    if (input.concerns.length === 0) return unsure('No reviewer concerns were recorded.');
    const fields = new Set(record.submitted.claims.map((c) => c.field));
    const linked = input.concerns.filter((c) =>
      record.submitted.addressesConcernIds.includes(c.concernId),
    );
    const supported = linked.filter((c) => c.claimFields.some((f) => fields.has(f)));
    if (supported.length) {
      return met(`Speaks to: ${supported.map((c) => c.concernId).join(', ')}.`);
    }
    return linked.length
      ? unsure('Submitter links a concern but no claim bears on it.')
      : notMet('Not linked to any reviewer concern.');
  },
};

export function assessRelevance(
  records: readonly NormalizedEvidence[],
  reliability: readonly ReliabilityResult[],
  input: AssessmentInput,
  config: AssessmentConfig,
  asOf: string,
): EvidenceAssessment[] {
  return records.map((record, i) => {
    const context = { record, reliability: reliability[i], input, config, asOf };
    const results = config.criteria.map((criterion) => ({
      criterion,
      ...ASSESSORS[criterion](context),
    }));
    return {
      evidenceKey: evidenceKey(record.submitted),
      results,
      requiresManualReview:
        reliability[i].requiresManualReview || results.some((r) => r.result !== 'met'),
    };
  });
}
