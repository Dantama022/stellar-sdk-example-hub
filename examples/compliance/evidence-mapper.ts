import { EvidenceRecord, EvidenceRequirement } from './evidence-requirements';

export interface EvidenceMapping {
  requirementId: string;
  evidenceIds: string[];
  missingRequiredTypes: string[];
  satisfied: boolean;
}

export interface MappingResult {
  mappings: EvidenceMapping[];
  evidenceToRequirements: Record<string, string[]>;
  unmappedEvidenceIds: string[];
  duplicateEvidenceReferences: string[];
  requirementsWithNoEvidence: string[];
}

export function mapEvidenceToRequirements(
  requirements: EvidenceRequirement[],
  evidence: EvidenceRecord[],
): MappingResult {
  const evidenceToRequirements: Record<string, string[]> = {};
  const seenIds = new Set<string>();
  const duplicateEvidenceReferences: string[] = [];

  for (const e of evidence) {
    if (seenIds.has(e.evidenceId)) duplicateEvidenceReferences.push(e.evidenceId);
    seenIds.add(e.evidenceId);
    evidenceToRequirements[e.evidenceId] = [];
  }

  const mappings: EvidenceMapping[] = requirements.map((req) => {
    const matched = evidence.filter((e) => {
      const typeMatch =
        req.requiredEvidenceTypes.includes(e.evidenceType) ||
        (req.optionalEvidenceTypes || []).includes(e.evidenceType);
      return typeMatch;
    });

    for (const m of matched) {
      evidenceToRequirements[m.evidenceId].push(req.requirementId);
    }

    const presentTypes = new Set(matched.map((m) => m.evidenceType));
    const missingRequiredTypes = req.requiredEvidenceTypes.filter((t) => !presentTypes.has(t));
    const requiredCount = matched.filter((m) => req.requiredEvidenceTypes.includes(m.evidenceType)).length;
    const satisfied = missingRequiredTypes.length === 0 && requiredCount >= req.minEvidenceCount;

    return {
      requirementId: req.requirementId,
      evidenceIds: matched.map((m) => m.evidenceId),
      missingRequiredTypes,
      satisfied,
    };
  });

  const unmappedEvidenceIds = Object.entries(evidenceToRequirements)
    .filter(([, reqs]) => reqs.length === 0)
    .map(([id]) => id);

  const requirementsWithNoEvidence = mappings
    .filter((m) => m.evidenceIds.length === 0)
    .map((m) => m.requirementId);

  return {
    mappings,
    evidenceToRequirements,
    unmappedEvidenceIds,
    duplicateEvidenceReferences,
    requirementsWithNoEvidence,
  };
}
