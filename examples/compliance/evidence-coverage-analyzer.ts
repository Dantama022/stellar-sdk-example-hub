import { checkEvidenceConsistency, ConsistencyIssue } from './evidence-consistency';
import { mapEvidenceToRequirements, MappingResult } from './evidence-mapper';
import { EvidenceRecord, EvidenceRequirement, validateRequirementConfig } from './evidence-requirements';

export type CoverageStatus =
  | 'complete'
  | 'partial'
  | 'missing'
  | 'stale'
  | 'invalid'
  | 'conflicting'
  | 'requires_manual_review';

export interface CoverageScoreConfig {
  completeScore: number;
  partialScore: number;
  missingScore: number;
  stalePenalty: number;
  invalidPenalty: number;
  conflictingPenalty: number;
  manualReviewScore: number;
}

export const DEFAULT_COVERAGE_SCORE_CONFIG: CoverageScoreConfig = {
  completeScore: 1,
  partialScore: 0.5,
  missingScore: 0,
  stalePenalty: 0.25,
  invalidPenalty: 0.5,
  conflictingPenalty: 0.25,
  manualReviewScore: 0.25,
};

export interface RequirementCoverageResult {
  requirementId: string;
  findingId: string;
  status: CoverageStatus;
  score: number;
  requiredEvidenceTypes: string[];
  presentEvidenceIds: string[];
  missingRequiredTypes: string[];
  staleEvidenceIds: string[];
  invalidEvidenceIds: string[];
  conflictingEvidenceIds: string[];
  manualReviewEvidenceIds: string[];
  notes: string[];
}

export interface CoverageAnalysis {
  findingId: string;
  timestamp: string;
  overallStatus: CoverageStatus;
  overallCoveragePercent: number;
  requirements: RequirementCoverageResult[];
  mapping: MappingResult;
  consistencyIssues: ConsistencyIssue[];
  configErrors: string[];
}

function isStale(record: EvidenceRecord, req: EvidenceRequirement, nowMs: number): boolean {
  if (record.verificationStatus === 'stale') return true;
  if (!req.freshnessWindowDays) return false;
  const collected = Date.parse(record.collectedAt);
  if (Number.isNaN(collected)) return false;
  const maxAgeMs = req.freshnessWindowDays * 24 * 60 * 60 * 1000;
  return nowMs - collected > maxAgeMs;
}

function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function aggregateStatus(results: RequirementCoverageResult[]): CoverageStatus {
  if (results.length === 0) return 'missing';
  if (results.some((r) => r.status === 'conflicting')) return 'conflicting';
  if (results.some((r) => r.status === 'invalid')) return 'invalid';
  if (results.some((r) => r.status === 'missing')) return 'missing';
  if (results.some((r) => r.status === 'stale')) return 'stale';
  if (results.some((r) => r.status === 'requires_manual_review')) return 'requires_manual_review';
  if (results.some((r) => r.status === 'partial')) return 'partial';
  return 'complete';
}

export function analyzeEvidenceCoverage(options: {
  findingId: string;
  requirements: EvidenceRequirement[];
  evidence: EvidenceRecord[];
  nowIso?: string;
  scoreConfig?: CoverageScoreConfig;
  expectedTransactionHash?: string;
  expectedAccountId?: string;
  expectedNetwork?: string;
}): CoverageAnalysis {
  const nowIso = options.nowIso || new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const scoreConfig = options.scoreConfig || DEFAULT_COVERAGE_SCORE_CONFIG;
  const configErrors = validateRequirementConfig({ requirements: options.requirements });
  const mapping = mapEvidenceToRequirements(options.requirements, options.evidence);
  const consistencyIssues = checkEvidenceConsistency(options.evidence, {
    expectedTransactionHash: options.expectedTransactionHash,
    expectedAccountId: options.expectedAccountId,
    expectedNetwork: options.expectedNetwork,
    nowIso,
  });

  const evidenceById = new Map(options.evidence.map((e) => [e.evidenceId, e]));

  const requirements: RequirementCoverageResult[] = options.requirements.map((req) => {
    const mappingEntry = mapping.mappings.find((m) => m.requirementId === req.requirementId);
    const evidenceIds = mappingEntry?.evidenceIds || [];
    const records = evidenceIds.map((id) => evidenceById.get(id)).filter((e): e is EvidenceRecord => !!e);

    const staleEvidenceIds = records.filter((r) => isStale(r, req, nowMs)).map((r) => r.evidenceId);
    const invalidEvidenceIds = records.filter((r) => r.verificationStatus === 'invalid').map((r) => r.evidenceId);
    const manualReviewEvidenceIds = records
      .filter((r) => r.verificationStatus === 'pending' || r.verificationStatus === 'unverified')
      .map((r) => r.evidenceId);
    const conflictingEvidenceIds = consistencyIssues
      .filter((i) => i.type === 'duplicate_conflicting_metadata' || i.type === 'mismatched_transaction_reference' || i.type === 'mismatched_account_reference' || i.type === 'mismatched_network_context')
      .flatMap((i) => i.evidenceIds)
      .filter((id) => evidenceIds.includes(id));

    const presentTypes = new Set(records.map((r) => r.evidenceType));
    const missingRequiredTypes = req.requiredEvidenceTypes.filter((t) => !presentTypes.has(t));
    const requiredCount = records.filter((r) => req.requiredEvidenceTypes.includes(r.evidenceType)).length;

    let status: CoverageStatus;
    const notes: string[] = [];
    if (evidenceIds.length === 0) {
      status = 'missing';
      notes.push('No supporting evidence mapped to requirement.');
    } else if (conflictingEvidenceIds.length > 0) {
      status = 'conflicting';
      notes.push('Conflicting evidence detected.');
    } else if (invalidEvidenceIds.length > 0) {
      status = 'invalid';
      notes.push('One or more evidence records are invalid.');
    } else if (missingRequiredTypes.length > 0 || requiredCount < req.minEvidenceCount) {
      status = 'partial';
      if (missingRequiredTypes.length > 0) notes.push(`Missing required types: ${missingRequiredTypes.join(', ')}`);
      if (requiredCount < req.minEvidenceCount) notes.push(`Required count ${req.minEvidenceCount} not met (have ${requiredCount}).`);
    } else if (staleEvidenceIds.length > 0) {
      status = 'stale';
      notes.push('Evidence is outside the freshness window.');
    } else if (manualReviewEvidenceIds.length > 0) {
      status = 'requires_manual_review';
      notes.push('Evidence exists but requires manual review or verification.');
    } else {
      status = 'complete';
      notes.push('All required evidence is present and current.');
    }

    let score = 0;
    if (status === 'complete') score = scoreConfig.completeScore;
    else if (status === 'partial') score = scoreConfig.partialScore;
    else if (status === 'missing') score = scoreConfig.missingScore;
    else if (status === 'requires_manual_review') score = scoreConfig.manualReviewScore;
    else if (status === 'stale') score = Math.max(0, scoreConfig.partialScore - scoreConfig.stalePenalty);
    else if (status === 'invalid') score = Math.max(0, scoreConfig.partialScore - scoreConfig.invalidPenalty);
    else if (status === 'conflicting') score = Math.max(0, scoreConfig.partialScore - scoreConfig.conflictingPenalty);
    score = clamp01(score);

    return {
      requirementId: req.requirementId,
      findingId: req.findingId,
      status,
      score,
      requiredEvidenceTypes: req.requiredEvidenceTypes,
      presentEvidenceIds: evidenceIds,
      missingRequiredTypes,
      staleEvidenceIds,
      invalidEvidenceIds,
      conflictingEvidenceIds: Array.from(new Set(conflictingEvidenceIds)),
      manualReviewEvidenceIds,
      notes,
    };
  });

  const overallCoveragePercent = requirements.length === 0
    ? 0
    : Math.round((requirements.reduce((sum, r) => sum + r.score, 0) / requirements.length) * 10000) / 100;

  return {
    findingId: options.findingId,
    timestamp: nowIso,
    overallStatus: aggregateStatus(requirements),
    overallCoveragePercent,
    requirements,
    mapping,
    consistencyIssues,
    configErrors,
  };
}
