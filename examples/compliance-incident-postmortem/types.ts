/**
 * Types for the Stellar Transaction Workflow Compliance Incident Postmortem and
 * Root Cause Analysis Engine (ISSUE-503).
 *
 * Application-level postmortem findings analyze internal governance, evidence,
 * and workflow controls. They do NOT establish a Stellar network protocol
 * failure and must distinguish verified facts from hypotheses.
 */

export type PostmortemId = string;
export type IncidentId = string;

export type PostmortemStatus =
  | 'draft'
  | 'under_review'
  | 'approved'
  | 'published'
  | 'superseded';

export type TimelineSourceKind =
  | 'alert'
  | 'investigation'
  | 'approval'
  | 'remediation'
  | 'workflow_event'
  | 'evidence';

export interface RawTimelineEvent {
  eventId: string;
  sourceKind: TimelineSourceKind;
  sourceRecordId: string;
  /** When the event occurred (ISO-8601). */
  occurredAt: string;
  /** When the event was ingested by the analytics/incident system. */
  ingestedAt?: string;
  actorId?: string;
  summary: string;
  workflowId?: string;
  workflowComponent?: string;
  policyId?: string;
  policyVersion?: string;
  controlId?: string;
  outcome?: 'succeeded' | 'failed' | 'bypassed' | 'unavailable' | 'info';
  evidenceRefs: string[];
}

export interface ReconstructedTimelineEvent {
  sequence: number;
  eventId: string;
  sourceKind: TimelineSourceKind;
  sourceRecordId: string;
  occurredAtNormalized: string;
  originalOccurredAt: string;
  ingestedAt?: string;
  ingestionLagMs?: number;
  actorId?: string;
  summary: string;
  workflowId?: string;
  workflowComponent?: string;
  policyId?: string;
  policyVersion?: string;
  controlId?: string;
  outcome?: 'succeeded' | 'failed' | 'bypassed' | 'unavailable' | 'info';
  evidenceRefs: string[];
}

export interface MissingTimelineInterval {
  afterEventId: string;
  beforeEventId: string;
  startTimestamp: string;
  endTimestamp: string;
  gapMs: number;
  note: string;
}

export interface ReconstructedTimeline {
  incidentId: IncidentId;
  events: ReconstructedTimelineEvent[];
  duplicateEventIdsRemoved: string[];
  outOfOrderCount: number;
  missingIntervals: MissingTimelineInterval[];
  warnings: string[];
}

export type RootCauseCategory =
  | 'application_configuration_error'
  | 'authorization_control_failure'
  | 'incorrect_policy_configuration'
  | 'evidence_collection_failure'
  | 'integration_or_dependency_failure'
  | 'transaction_workflow_sequencing_error'
  | 'operational_process_failure'
  | 'external_service_disruption'
  | 'unknown_or_undetermined';

export type RootCauseConclusion = 'confirmed' | 'probable' | 'possible' | 'undetermined';

export interface ReasoningHistoryEntry {
  timestamp: string;
  investigatorId: string;
  note: string;
  conclusionAtTime: RootCauseConclusion;
}

export interface RootCauseCandidate {
  candidateId: string;
  category: RootCauseCategory;
  explanation: string;
  supportingEvidenceRefs: string[];
  contradictoryEvidenceRefs: string[];
  investigatorId: string;
  conclusion: RootCauseConclusion;
  /** True only when conclusion is 'confirmed' and backed by supporting evidence. */
  verifiedFact: boolean;
  reasoningHistory: ReasoningHistoryEntry[];
}

export type ContributingFactorKind =
  | 'repeated_failure'
  | 'missing_control'
  | 'delayed_detection_or_escalation'
  | 'amplifying_dependency'
  | 'policy_version_correlation';

export interface ContributingFactor {
  factorId: string;
  kind: ContributingFactorKind;
  description: string;
  correlatedPolicyVersion?: string;
  evidenceRefs: string[];
  /** Always false: contributing factors are separated from direct causes. */
  isDirectCause: false;
  correlationNote: string;
}

export type ControlStatus =
  | 'operated_correctly'
  | 'failed'
  | 'bypassed'
  | 'unavailable'
  | 'insufficient_evidence';

export interface ControlSpecification {
  controlId: string;
  controlName: string;
  expectedBehavior: string;
  policyRefs: string[];
  requiredEvidenceRefs?: string[];
}

export interface ControlFailureFinding {
  controlId: string;
  controlName: string;
  status: ControlStatus;
  expectedBehavior: string;
  observedBehavior: string;
  policyRefs: string[];
  evidenceRefs: string[];
  missingEvidenceNeeded?: string[];
}

export interface ControlEffectivenessSummary {
  totalControlsEvaluated: number;
  operatedCorrectly: number;
  failed: number;
  bypassed: number;
  unavailable: number;
  insufficientEvidence: number;
  findings: ControlFailureFinding[];
}

export type ImpactDimension =
  | 'affected_workflows'
  | 'affected_accounts_or_records'
  | 'processing_delay_or_failure'
  | 'evidence_availability'
  | 'operational_disruption'
  | 'policy_enforcement_impact'
  | 'remediation_effort';

export type ImpactCertainty = 'confirmed' | 'estimated' | 'insufficient_evidence';

export interface ImpactFinding {
  dimension: ImpactDimension;
  certainty: ImpactCertainty;
  summary: string;
  methodology: string;
  dataSources: string[];
  insufficientEvidenceNote?: string;
}

export interface ImpactAssessment {
  findings: ImpactFinding[];
  confirmedCount: number;
  estimatedCount: number;
  insufficientEvidenceCount: number;
  ledgerImpactDisclaimer: string;
}

export type ActionKind = 'corrective' | 'preventive';
export type ActionStatus = 'open' | 'in_progress' | 'completed' | 'verified' | 'cancelled';
export type ActionPriority = 'P1' | 'P2' | 'P3' | 'P4';

export interface PostmortemAction {
  actionId: string;
  kind: ActionKind;
  title: string;
  description: string;
  owner: string;
  priority: ActionPriority;
  deadline: string;
  status: ActionStatus;
  linkedRootCauseIds: string[];
  completionEvidenceRefs: string[];
  verifiedBy?: string;
  verifiedAt?: string;
}

export interface RecurrenceIndicator {
  currentIncidentId: IncidentId;
  previousPostmortemId: PostmortemId;
  previousIncidentId: IncidentId;
  sharedRootCauseCategories: RootCauseCategory[];
  repeatedFailedControlIds: string[];
  sharedWorkflowComponents: string[];
  recurrenceAfterCorrectiveAction: boolean;
  note: string;
}

export interface ReviewApprovalRecord {
  reviewerId: string;
  role: string;
  decision: 'approved' | 'changes_requested';
  comment: string;
  decidedAt: string;
}

export interface PostmortemRecord {
  postmortemId: PostmortemId;
  incidentId: IncidentId;
  status: PostmortemStatus;
  executiveSummary: string;
  incidentScope: string;
  timeline: ReconstructedTimeline;
  rootCauseCandidates: RootCauseCandidate[];
  contributingFactors: ContributingFactor[];
  controlAssessment: ControlEffectivenessSummary;
  impactAssessment: ImpactAssessment;
  actions: PostmortemAction[];
  recurrenceIndicators: RecurrenceIndicator[];
  outstandingRisks: string[];
  supportingEvidenceRefs: string[];
  reviewHistory: ReviewApprovalRecord[];
  createdAt: string;
  updatedAt: string;
  applicationOnlyDisclaimer: string;
}
