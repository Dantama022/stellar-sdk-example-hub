import { StrKey } from '@stellar/stellar-sdk';
import { evidenceKey, normalizeEvidence } from './appeal-evidence-normalizer';
import { checkReliability } from './evidence-reliability-checker';
import { assessRelevance } from './evidence-relevance-assessor';
import { compareEvidence } from './original-evidence-comparator';
import {
  AssessmentConfig,
  AssessmentInput,
  EvidenceAssessment,
  EvidenceComparison,
  NetworkObservationSource,
  NormalizedEvidence,
  ReliabilityResult,
} from './types';

export interface DecisionSupportReport {
  appealId: string;
  generatedAt: string;
  grounds: string[];
  originalDecision: { decisionId: string; outcome: string; reasoning: string };
  concerns: AssessmentInput['concerns'];
  inventory: Array<NormalizedEvidence & { evidenceKey: string }>;
  comparisons: EvidenceComparison[];
  reliability: ReliabilityResult[];
  assessments: EvidenceAssessment[];
  supportingInformation: string[];
  contradictoryInformation: string[];
  evidenceGaps: string[];
  reviewerQuestions: string[];
  manualReviewRequired: boolean;
  notice: string;
}

export const NOTICE =
  'Decision support only. No approval or rejection is recommended. Results do not prove authenticity.';

/** Masks configured fields, and anything that is a Stellar secret seed, in report output. */
function redactor(config: AssessmentConfig) {
  return (field: string, value: string | null): string | null => {
    if (value === null) return null;
    const name = field.replace(/^claim:/, '');
    return config.sensitiveClaimFields.includes(name) ||
      StrKey.isValidEd25519SecretSeed(value.trim())
      ? '[redacted]'
      : value;
  };
}

export async function buildDecisionSupportReport(
  input: AssessmentInput,
  config: AssessmentConfig,
  generatedAt: string,
  source?: NetworkObservationSource,
): Promise<DecisionSupportReport> {
  const { appeal, decision } = input;
  if (appeal.decisionId !== decision.decisionId) {
    throw new Error(`Appeal ${appeal.appealId} does not reference ${decision.decisionId}.`);
  }
  const original = input.originalEvidence.map((e) => normalizeEvidence(e, 'original'));
  const added = input.appealEvidence.map((e) => normalizeEvidence(e, 'appeal'));
  const all = [...original, ...added];

  const comparisons = compareEvidence(original, added);
  const reliability = await checkReliability(all, decision, config, source);
  const assessments = assessRelevance(all, reliability, input, config, generatedAt);

  const gaps: string[] = [];
  const present = new Set(all.map((e) => evidenceKey(e.submitted)));
  for (const ref of [...decision.evidence, ...appeal.evidence]) {
    if (!present.has(evidenceKey(ref)))
      gaps.push(`${evidenceKey(ref)} was cited but not supplied.`);
  }
  const listed = new Set(appeal.evidence.map(evidenceKey));
  for (const e of added) {
    const key = evidenceKey(e.submitted);
    if (!listed.has(key)) gaps.push(`${key} is not listed on the appeal record.`);
  }
  for (const concern of input.concerns) {
    const fields = new Set(added.flatMap((e) => e.submitted.claims.map((c) => c.field)));
    if (!concern.claimFields.some((f) => fields.has(f))) {
      gaps.push(`No new evidence speaks to concern ${concern.concernId}.`);
    }
  }

  const supporting: string[] = [];
  const contradictory: string[] = [];
  for (const c of comparisons) {
    if (c.kinds.includes('contradictory') || c.kinds.includes('revision_conflict')) {
      contradictory.push(`${c.evidenceKey}: ${c.explanation}`);
    } else {
      supporting.push(`${c.evidenceKey}: ${c.explanation}`);
    }
  }
  const questions: string[] = [];
  for (const r of reliability) {
    if (r.verification === 'matches_network_observation') {
      supporting.push(`${r.evidenceKey}: observable claims match the network.`);
    }
    if (r.verification === 'contradicted_by_network_observation') {
      contradictory.push(`${r.evidenceKey}: a claim disagrees with the network.`);
    }
    for (const f of r.flags) {
      questions.push(`Can ${r.evidenceKey} be relied on? ${f.explanation}`);
    }
    if (r.verification !== 'matches_network_observation') {
      questions.push(`How should ${r.evidenceKey} be corroborated (${r.verification})?`);
    }
  }
  for (const c of comparisons.filter((x) => x.kinds.includes('contradictory'))) {
    questions.push(`Which value is right for ${c.evidenceKey} vs ${c.relatedKeys.join(', ')}?`);
  }

  const redact = redactor(config);
  const inventory = all.map((e) => ({
    ...e,
    evidenceKey: evidenceKey(e.submitted),
    submitted: {
      ...e.submitted,
      claims: e.submitted.claims.map((c) => ({
        field: c.field,
        value: redact(c.field, c.value) as string,
      })),
    },
  }));

  return {
    appealId: appeal.appealId,
    generatedAt,
    grounds: [...appeal.grounds],
    originalDecision: {
      decisionId: decision.decisionId,
      outcome: decision.outcome,
      reasoning: decision.reasoning,
    },
    concerns: structuredClone(input.concerns),
    inventory,
    comparisons: comparisons.map((c) => ({
      ...c,
      differences: c.differences.map((d) => ({
        field: d.field,
        before: redact(d.field, d.before),
        after: redact(d.field, d.after),
      })),
    })),
    reliability,
    assessments,
    supportingInformation: supporting,
    contradictoryInformation: contradictory,
    evidenceGaps: gaps,
    reviewerQuestions: questions,
    manualReviewRequired: gaps.length > 0 || assessments.some((a) => a.requiresManualReview),
    notice: NOTICE,
  };
}
