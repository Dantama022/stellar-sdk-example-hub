import { PostmortemValidationError } from './postmortem-model';
import {
  ReconstructedTimeline,
  RootCauseCandidate,
  RootCauseCategory,
  RootCauseConclusion,
} from './types';

export interface RootCauseRule {
  ruleId: string;
  category: RootCauseCategory;
  description: string;
  matches: (timeline: ReconstructedTimeline) => {
    matched: boolean;
    supportingEvidenceRefs: string[];
    explanation: string;
  };
}

export interface CreateCandidateInput {
  candidateId: string;
  category: RootCauseCategory;
  explanation: string;
  supportingEvidenceRefs: string[];
  contradictoryEvidenceRefs?: string[];
  investigatorId: string;
  requestedConclusion: RootCauseConclusion;
  timestamp: string;
}

/**
 * Creates a RootCauseCandidate while enforcing evidence requirements:
 * an unsupported conclusion (no supporting evidence or unresolved
 * contradictions) cannot be marked `confirmed` / `verifiedFact: true`.
 */
export function createRootCauseCandidate(input: CreateCandidateInput): RootCauseCandidate {
  if (!input.candidateId.trim() || !input.explanation.trim() || !input.investigatorId.trim()) {
    throw new PostmortemValidationError(
      'RootCauseCandidate requires candidateId, explanation, and investigatorId',
    );
  }

  const contradictory = [...(input.contradictoryEvidenceRefs ?? [])];
  const supporting = Array.from(new Set(input.supportingEvidenceRefs));

  let conclusion: RootCauseConclusion = input.requestedConclusion;
  let reasoningNote = `Initial assessment by ${input.investigatorId}: ${input.requestedConclusion}.`;

  if (supporting.length === 0 && (conclusion === 'confirmed' || conclusion === 'probable')) {
    conclusion = 'possible';
    reasoningNote =
      'Downgraded to "possible" (not verified fact): no supporting evidence references provided.';
  } else if (contradictory.length > 0 && conclusion === 'confirmed') {
    conclusion = 'probable';
    reasoningNote =
      'Downgraded from "confirmed" to "probable" due to unresolved contradictory evidence.';
  }

  const verifiedFact =
    conclusion === 'confirmed' && supporting.length > 0 && contradictory.length === 0;

  return {
    candidateId: input.candidateId,
    category: input.category,
    explanation: input.explanation,
    supportingEvidenceRefs: supporting,
    contradictoryEvidenceRefs: contradictory,
    investigatorId: input.investigatorId,
    conclusion,
    verifiedFact,
    reasoningHistory: [
      {
        timestamp: input.timestamp,
        investigatorId: input.investigatorId,
        note: reasoningNote,
        conclusionAtTime: conclusion,
      },
    ],
  };
}

export const DEFAULT_ROOT_CAUSE_RULES: RootCauseRule[] = [
  {
    ruleId: 'rc-evidence-collection',
    category: 'evidence_collection_failure',
    description: 'Detects failed or unavailable evidence collection/verification controls.',
    matches: (timeline) => {
      const matching = timeline.events.filter(
        (e) =>
          (e.sourceKind === 'evidence' || e.controlId?.includes('evidence')) &&
          (e.outcome === 'failed' || e.outcome === 'unavailable'),
      );
      return {
        matched: matching.length > 0,
        supportingEvidenceRefs: Array.from(new Set(matching.flatMap((e) => e.evidenceRefs))),
        explanation: `Evidence collection or verification failed/unavailable in ${matching.length} timeline event(s).`,
      };
    },
  },
  {
    ruleId: 'rc-authz-control',
    category: 'authorization_control_failure',
    description: 'Detects bypassed or failed authorization controls.',
    matches: (timeline) => {
      const matching = timeline.events.filter(
        (e) =>
          e.controlId?.includes('auth') &&
          (e.outcome === 'failed' || e.outcome === 'bypassed'),
      );
      return {
        matched: matching.length > 0,
        supportingEvidenceRefs: Array.from(new Set(matching.flatMap((e) => e.evidenceRefs))),
        explanation: `Authorization control failed or was bypassed in ${matching.length} event(s).`,
      };
    },
  },
];

/**
 * Evaluates configurable root cause rules against a reconstructed timeline to
 * propose evidence-backed root cause candidates (classified as `probable`
 * until confirmed by an investigator).
 */
export function analyzeRootCauseCandidates(
  timeline: ReconstructedTimeline,
  rules: RootCauseRule[] = DEFAULT_ROOT_CAUSE_RULES,
  investigatorId: string = 'system:root-cause-analyzer',
  now: string = new Date().toISOString(),
): RootCauseCandidate[] {
  const candidates: RootCauseCandidate[] = [];
  let seq = 0;

  for (const rule of rules) {
    const res = rule.matches(timeline);
    if (!res.matched) continue;
    seq += 1;
    candidates.push(
      createCandidateCandidateFromRule(
        `rc-${String(seq).padStart(3, '0')}`,
        rule.category,
        res.explanation,
        res.supportingEvidenceRefs,
        investigatorId,
        now,
      ),
    );
  }

  return candidates;
}

function createCandidateCandidateFromRule(
  candidateId: string,
  category: RootCauseCategory,
  explanation: string,
  supportingEvidenceRefs: string[],
  investigatorId: string,
  timestamp: string,
): RootCauseCandidate {
  return createRootCauseCandidate({
    candidateId,
    category,
    explanation,
    supportingEvidenceRefs,
    investigatorId,
    requestedConclusion: supportingEvidenceRefs.length > 0 ? 'probable' : 'possible',
    timestamp,
  });
}
