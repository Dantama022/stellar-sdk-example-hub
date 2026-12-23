/**
 * Shared models and deterministic utilities for application-level Stellar
 * transaction compliance incident correlation, relationship tracking,
 * controlled consolidation, and lifecycle synchronization (ISSUE-555).
 *
 * Application-level compliance operations example only; not a Stellar protocol
 * capability. Shared symptoms never establish a common root cause.
 */

export const INCIDENT_CORRELATION_DISCLAIMER =
  'Application-level compliance incident correlation only. Similarity scores and ' +
  'duplicate candidates are review recommendations and do not prove a common root ' +
  'cause, perform automatic merging, or represent a Stellar protocol capability.';

export type IncidentSeverity = 'critical' | 'high' | 'medium' | 'low';

export type IncidentCategory =
  | 'audit_ingestion'
  | 'transaction_processing'
  | 'evidence_storage'
  | 'evidence_retrieval'
  | 'latency_performance'
  | 'queue_backlog'
  | 'availability'
  | 'dependency_outage'
  | 'telemetry_gap'
  | 'compliance_integrity'
  | 'unknown';

export type IncidentStatus =
  | 'open'
  | 'acknowledged'
  | 'investigating'
  | 'resolved'
  | 'closed';

export type IncidentRelationshipType =
  | 'duplicate_of'
  | 'related_to'
  | 'caused_by'
  | 'depends_on'
  | 'supersedes';

export type DuplicateCandidateStatus = 'proposed' | 'confirmed' | 'dismissed';

export type StatusResolutionStrategy =
  | 'keep_survivor'
  | 'prefer_more_active'
  | 'explicit';

export interface RawIncidentSignal {
  signalId?: unknown;
  sourceSystem?: unknown;
  severity?: unknown;
  category?: unknown;
  serviceIds?: unknown;
  timestamp?: unknown;
  title?: unknown;
  description?: unknown;
  dependencies?: unknown;
  metadata?: unknown;
}

export interface SignalValidationError {
  field: string;
  code: string;
  message: string;
  recommendedAction: string;
}

export interface NormalizedIncidentSignal {
  signalId: string;
  sourceSystem: string;
  severity: IncidentSeverity;
  rawSeverity: string;
  category: IncidentCategory;
  rawCategory: string;
  serviceIds: string[];
  rawServiceIds: string[];
  timestampUtc: string;
  timestampMs: number;
  title: string;
  description: string;
  dependencies: string[];
  metadata: Record<string, unknown>;
  transformations: string[];
  originalSignal: unknown;
}

export interface SignalNormalizationResult {
  valid: boolean;
  signal?: NormalizedIncidentSignal;
  errors: SignalValidationError[];
  originalSignal: unknown;
}

export interface IncidentHistoryEntry {
  entryId: string;
  incidentId: string;
  timestampUtc: string;
  actor: string;
  action:
    | 'created'
    | 'signal_attached'
    | 'status_changed'
    | 'owner_changed'
    | 'relationship_added'
    | 'consolidated_survivor'
    | 'consolidated_duplicate';
  fromStatus?: IncidentStatus;
  toStatus?: IncidentStatus;
  detail: string;
  relatedIncidentId?: string;
}

export interface IncidentRecord {
  incidentId: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  category: IncidentCategory;
  secondaryCategories: IncidentCategory[];
  status: IncidentStatus;
  affectedServices: string[];
  dependencyRefs: string[];
  detectedAtUtc: string;
  detectedAtMs: number;
  signalRefs: string[];
  owner: string | null;
  relatedIncidentIds: string[];
  /** Present on surviving record after authorized consolidation. */
  consolidatedFromIncidentIds: string[];
  /** Present on duplicate record retained immutably after consolidation. */
  consolidatedIntoIncidentId: string | null;
  history: IncidentHistoryEntry[];
  /** Original history preserved verbatim from consolidated source incidents. */
  preservedSourceHistory: Record<string, IncidentHistoryEntry[]>;
}

export interface DuplicateDetectionConfig {
  timeWindowSeconds: number;
  minCandidateScore: number;
  sharedServiceWeight: number;
  categoryMatchWeight: number;
  timeOverlapWeight: number;
  sharedDependencyWeight: number;
  matchingSignalWeight: number;
  /** Disabled by default so matching wording/titles never trigger false duplicates. */
  enableDescriptionSimilarity: boolean;
  descriptionSimilarityWeight: number;
  minDescriptionJaccard: number;
}

export interface DuplicateIncidentCandidate {
  candidateId: string;
  incidentIds: [string, string];
  status: DuplicateCandidateStatus;
  score: number;
  timeDeltaSeconds: number;
  sharedServices: string[];
  sharedDependencies: string[];
  matchingSignals: string[];
  categoryMatch: boolean;
  descriptionSimilarity: number | null;
  matchedCriteria: string[];
  explanation: string;
  autoMerged: false;
  causationDisclaimer: string;
}

export interface IncidentRelationship {
  relationshipId: string;
  sourceIncidentId: string;
  targetIncidentId: string;
  type: IncidentRelationshipType;
  createdAtUtc: string;
  createdBy: string;
  authorizerRole: string;
  rationale: string;
  confirmed: boolean;
}

export interface ConsolidationRequest {
  decisionId: string;
  authorizedBy: string;
  authorizerRole: string;
  decidedAtUtc: string;
  reason: string;
  statusResolutionStrategy?: StatusResolutionStrategy;
  explicitTargetStatus?: IncidentStatus;
  preferredOwner?: string | null;
}

export interface ConsolidationConflict {
  conflictId: string;
  type: 'status_divergence' | 'ownership_conflict';
  survivorIncidentId: string;
  duplicateIncidentId: string;
  survivorValue: string;
  duplicateValue: string;
  resolution: string;
}

export interface ConsolidationDecision {
  decisionId: string;
  survivorIncidentId: string;
  consolidatedIncidentId: string;
  authorizedBy: string;
  authorizerRole: string;
  decidedAtUtc: string;
  reason: string;
  reconciledSeverity: IncidentSeverity;
  reconciledStatus: IncidentStatus;
  reconciledOwner: string | null;
  combinedSignalRefs: string[];
  combinedAffectedServices: string[];
  conflicts: ConsolidationConflict[];
}

export interface IncidentStatusConflict {
  conflictId: string;
  kind: 'consolidated_status_divergence' | 'duplicate_status_divergence' | 'causal_order_conflict';
  incidentIds: [string, string];
  statuses: [IncidentStatus, IncidentStatus];
  detail: string;
  recommendedAction: string;
}

export interface IncidentCorrelationReport {
  reportId: string;
  generatedAt: string;
  incidentInventory: Array<{
    incidentId: string;
    title: string;
    severity: IncidentSeverity;
    category: IncidentCategory;
    status: IncidentStatus;
    affectedServices: string[];
    owner: string | null;
    signalCount: number;
    consolidatedIntoIncidentId: string | null;
    consolidatedFromIncidentIds: string[];
    relatedIncidentIds: string[];
  }>;
  proposedDuplicateCandidates: DuplicateIncidentCandidate[];
  confirmedRelationships: IncidentRelationship[];
  consolidationHistory: ConsolidationDecision[];
  independentIncidentIds: string[];
  unresolvedConflicts: IncidentStatusConflict[];
  recommendedReviewActions: string[];
  limitations: string[];
  disclaimer: string;
}

export const INCIDENT_SEVERITY_RANK: Record<IncidentSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const DEFAULT_AUTHORIZED_ROLES: readonly string[] = [
  'incident_commander',
  'compliance_lead',
  'dr_lead',
];

export function parseIncidentTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new TypeError(`Invalid ISO-8601 timestamp: "${iso}".`);
  }
  return ms;
}

export function roundCorrelationScore(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function higherSeverity(a: IncidentSeverity, b: IncidentSeverity): IncidentSeverity {
  return INCIDENT_SEVERITY_RANK[a] <= INCIDENT_SEVERITY_RANK[b] ? a : b;
}

export function uniqueSortedStrings(items: readonly string[]): string[] {
  return [...new Set(items.map((s) => s.trim()).filter(Boolean))].sort();
}