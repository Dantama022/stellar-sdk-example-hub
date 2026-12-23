/**
 * Detects potential duplicate incident candidates using configurable weighted
 * criteria and explicit explanations. Never auto-merges incidents and never
 * treats matching titles or close timestamps alone as duplicates (ISSUE-555).
 */
import {
  DuplicateDetectionConfig,
  DuplicateIncidentCandidate,
  IncidentRecord,
  roundCorrelationScore,
} from './incident-types';

const DUPLICATE_DISCLAIMER =
  'Proposed duplicate candidate only; shared symptoms do not establish a common root cause.';

export function buildDefaultDuplicateDetectionConfig(
  overrides: Partial<DuplicateDetectionConfig> = {},
): DuplicateDetectionConfig {
  return {
    timeWindowSeconds: 600,
    minCandidateScore: 0.55,
    sharedServiceWeight: 0.3,
    categoryMatchWeight: 0.25,
    timeOverlapWeight: 0.15,
    sharedDependencyWeight: 0.3,
    matchingSignalWeight: 0.5,
    enableDescriptionSimilarity: false,
    descriptionSimilarityWeight: 0.15,
    minDescriptionJaccard: 0.6,
    ...overrides,
  };
}

function jaccardSimilarity(textA: string, textB: string): number {
  const tokenize = (s: string): Set<string> =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .split(/\s+/)
        .filter((tok) => tok.length > 2),
    );
  const a = tokenize(textA);
  const b = tokenize(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let intersect = 0;
  for (const tok of a) {
    if (b.has(tok)) intersect += 1;
  }
  const union = a.size + b.size - intersect;
  return union === 0 ? 0 : roundCorrelationScore(intersect / union, 2);
}

function categoryOverlap(a: IncidentRecord, b: IncidentRecord): boolean {
  const setA = new Set([a.category, ...a.secondaryCategories]);
  const setB = new Set([b.category, ...b.secondaryCategories]);
  for (const cat of setA) {
    if (cat !== 'unknown' && setB.has(cat)) {
      return true;
    }
  }
  return false;
}

/**
 * Identifies proposed duplicate incident pairs among active (non-consolidated)
 * incident records. Returns deterministic explanations for every candidate.
 */
export function detectDuplicateIncidentCandidates(
  incidents: readonly IncidentRecord[],
  config: DuplicateDetectionConfig = buildDefaultDuplicateDetectionConfig(),
): DuplicateIncidentCandidate[] {
  const active = [...incidents]
    .filter((i) => i.consolidatedIntoIncidentId === null)
    .sort((a, b) => a.incidentId.localeCompare(b.incidentId));

  const candidates: DuplicateIncidentCandidate[] = [];
  let seq = 1;

  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];

      const timeDeltaSeconds = roundCorrelationScore(
        Math.abs(a.detectedAtMs - b.detectedAtMs) / 1000,
      );
      const timeOverlaps = timeDeltaSeconds <= config.timeWindowSeconds;

      const sharedServices = a.affectedServices
        .filter((s) => b.affectedServices.includes(s))
        .sort();
      const sharedDependencies = a.dependencyRefs
        .filter((d) => b.dependencyRefs.includes(d))
        .sort();
      const matchingSignals = a.signalRefs
        .filter((s) => b.signalRefs.includes(s))
        .sort();
      const sameCategory = categoryOverlap(a, b);

      // Structural guard: close timestamps and/or matching wording alone MUST NOT qualify.
      const hasStructuralOverlap =
        matchingSignals.length > 0 ||
        sharedDependencies.length > 0 ||
        (sharedServices.length > 0 && sameCategory);

      if (!hasStructuralOverlap) {
        continue;
      }

      let score = 0;
      const matchedCriteria: string[] = [];
      const reasons: string[] = [];

      if (matchingSignals.length > 0) {
        score += config.matchingSignalWeight;
        matchedCriteria.push('matching_signals');
        reasons.push(`shared signal(s): ${matchingSignals.join(', ')}`);
      }
      if (sharedServices.length > 0) {
        score += config.sharedServiceWeight;
        matchedCriteria.push('shared_services');
        reasons.push(`shared affected service(s): ${sharedServices.join(', ')}`);
      }
      if (sharedDependencies.length > 0) {
        score += config.sharedDependencyWeight;
        matchedCriteria.push('shared_dependencies');
        reasons.push(`shared dependency ref(s): ${sharedDependencies.join(', ')}`);
      }
      if (sameCategory) {
        score += config.categoryMatchWeight;
        matchedCriteria.push('similar_category');
        reasons.push(`matching category (${a.category}/${b.category})`);
      }
      if (timeOverlaps) {
        score += config.timeOverlapWeight;
        matchedCriteria.push('overlapping_time_window');
        reasons.push(`detected ${timeDeltaSeconds}s apart (window=${config.timeWindowSeconds}s)`);
      }

      let descriptionSimilarity: number | null = null;
      if (config.enableDescriptionSimilarity) {
        descriptionSimilarity = jaccardSimilarity(a.description, b.description);
        if (descriptionSimilarity >= config.minDescriptionJaccard) {
          score += config.descriptionSimilarityWeight;
          matchedCriteria.push('similar_description');
          reasons.push(`description Jaccard similarity=${descriptionSimilarity}`);
        }
      }

      const cappedScore = roundCorrelationScore(Math.min(1, score), 2);
      if (cappedScore < config.minCandidateScore) {
        continue;
      }

      candidates.push({
        candidateId: `dup-cand-${String(seq++).padStart(3, '0')}`,
        incidentIds: [a.incidentId, b.incidentId],
        status: 'proposed',
        score: cappedScore,
        timeDeltaSeconds,
        sharedServices,
        sharedDependencies,
        matchingSignals,
        categoryMatch: sameCategory,
        descriptionSimilarity,
        matchedCriteria,
        explanation:
          `Candidate duplicate pair ("${a.incidentId}", "${b.incidentId}", score=${cappedScore}): ` +
          `${reasons.join('; ')}. Requires authorized review before consolidation.`,
        autoMerged: false,
        causationDisclaimer: DUPLICATE_DISCLAIMER,
      });
    }
  }

  return candidates.sort(
    (a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId),
  );
}