/**
 * Stellar Transaction Workflow Compliance Incident Postmortem & Root Cause Analysis Engine (ISSUE-503).
 *
 * Run: npx ts-node examples/compliance-incident-postmortem/index.ts
 */
import { ActionTracker } from './action-tracker';
import { analyzeContributingFactors } from './contributing-factor-analyzer';
import { analyzeControls } from './control-analyzer';
import { assessImpact } from './impact-assessor';
import {
  APPLICATION_POSTMORTEM_DISCLAIMER,
  transitionPostmortemStatus,
  validatePostmortemRecord,
} from './postmortem-model';
import { analyzeRecurrence } from './recurrence-analyzer';
import {
  exportPostmortemAsJson,
  formatPostmortemAsMarkdown,
} from './report-generator';
import {
  analyzeRootCauseCandidates,
  createRootCauseCandidate,
} from './root-cause-analyzer';
import { reconstructTimeline } from './timeline-reconstructor';
import {
  ControlSpecification,
  PostmortemRecord,
  RawTimelineEvent,
} from './types';

export * from './types';
export * from './postmortem-model';
export * from './timeline-reconstructor';
export * from './root-cause-analyzer';
export * from './contributing-factor-analyzer';
export * from './control-analyzer';
export * from './impact-assessor';
export * from './action-tracker';
export * from './recurrence-analyzer';
export * from './report-generator';

export function runDemo(): void {
  const rawEvents: RawTimelineEvent[] = [
    {
      eventId: 'pm-ev-1',
      sourceKind: 'workflow_event',
      sourceRecordId: 'wf-treasury-101',
      occurredAt: '2026-12-01T10:00:00.000Z',
      ingestedAt: '2026-12-01T10:00:05.000Z',
      summary: 'Evidence hash verification failed for wf-treasury-101',
      workflowId: 'wf-treasury-101',
      workflowComponent: 'evidence-pipeline',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      controlId: 'ctrl-evidence-integrity',
      outcome: 'failed',
      evidenceRefs: ['ev-integrity-101'],
    },
    {
      eventId: 'pm-ev-2',
      sourceKind: 'workflow_event',
      sourceRecordId: 'wf-treasury-101-retry',
      occurredAt: '2026-12-01T10:01:00.000Z',
      summary: 'Repeated workflow submission attempt failed',
      workflowId: 'wf-treasury-101',
      workflowComponent: 'evidence-pipeline',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      outcome: 'failed',
      evidenceRefs: ['ev-sub-fail-101'],
    },
    {
      eventId: 'pm-ev-3',
      sourceKind: 'alert',
      sourceRecordId: 'alert-0001',
      occurredAt: '2026-12-01T10:07:00.000Z',
      summary: 'High-severity integrity alert raised',
      workflowId: 'wf-treasury-101',
      workflowComponent: 'alerting-engine',
      controlId: 'ctrl-alerting',
      outcome: 'succeeded',
      evidenceRefs: ['ev-integrity-101'],
    },
    {
      eventId: 'pm-ev-4',
      sourceKind: 'remediation',
      sourceRecordId: 'exec-0001',
      occurredAt: '2026-12-01T10:15:00.000Z',
      actorId: 'responder-alice',
      summary: 'Suspended wf-treasury-101 and verified checkpoint restoration',
      workflowId: 'wf-treasury-101',
      workflowComponent: 'remediation-coordinator',
      outcome: 'succeeded',
      evidenceRefs: ['ev-suspension-proof-1'],
    },
  ];

  const timeline = reconstructTimeline('inc-0001', rawEvents, {
    maxGapThresholdMs: 20 * 60 * 1000,
  });

  const ruleCandidates = analyzeRootCauseCandidates(
    timeline,
    undefined,
    'investigator-alice',
    '2026-12-02T09:00:00.000Z',
  );

  // Confirm the evidence-backed candidate and add an unconfirmed hypothesis
  const confirmedCause = createRootCauseCandidate({
    candidateId: 'rc-confirmed-1',
    category: 'evidence_collection_failure',
    explanation: 'Evidence pipeline failed to persist checkpoint metadata before hash verification.',
    supportingEvidenceRefs: ['ev-integrity-101'],
    investigatorId: 'investigator-alice',
    requestedConclusion: 'confirmed',
    timestamp: '2026-12-02T09:10:00.000Z',
  });

  const hypothesis = createRootCauseCandidate({
    candidateId: 'rc-hypothesis-2',
    category: 'external_service_disruption',
    explanation: 'Possible transient storage latency spike (unverified).',
    supportingEvidenceRefs: [],
    investigatorId: 'investigator-alice',
    requestedConclusion: 'confirmed', // Automatically downgraded to 'possible' (no evidence)
    timestamp: '2026-12-02T09:15:00.000Z',
  });

  const contributingFactors = analyzeContributingFactors(timeline);
  const controlSpecs: ControlSpecification[] = [
    {
      controlId: 'ctrl-evidence-integrity',
      controlName: 'Evidence Integrity Verifier',
      expectedBehavior: 'Verify SHA-256 chain before archival.',
      policyRefs: ['treasury-policy@2.0.0'],
    },
    {
      controlId: 'ctrl-alerting',
      controlName: 'Compliance Alerting Engine',
      expectedBehavior: 'Raise high-severity alert on integrity failure.',
      policyRefs: ['alert-rule-integrity'],
    },
  ];
  const controlAssessment = analyzeControls(controlSpecs, timeline);
  const impactAssessment = assessImpact(timeline, controlAssessment, {
    estimatedOperationalDisruption: '15 minutes of manual treasury review',
    remediationEffortHours: 2,
  });

  const tracker = new ActionTracker();
  const corrective = tracker.generateCorrectiveRecommendations(
    [confirmedCause, hypothesis],
    'engineer-bob',
    '2026-12-10T00:00:00.000Z',
  );
  const preventive = tracker.createAction({
    kind: 'preventive',
    title: 'Add pre-archival checkpoint completeness gate',
    description: 'Block archival if checkpoint metadata is missing.',
    owner: 'engineer-bob',
    priority: 'P2',
    deadline: '2026-12-15T00:00:00.000Z',
    linkedRootCauseIds: [confirmedCause.candidateId],
  });

  const previousPostmortem: PostmortemRecord = {
    postmortemId: 'pm-2026-000',
    incidentId: 'inc-0000',
    status: 'published',
    executiveSummary: 'Prior evidence pipeline failure.',
    incidentScope: 'testnet',
    timeline: reconstructTimeline('inc-0000', [rawEvents[0]]),
    rootCauseCandidates: [confirmedCause],
    contributingFactors: [],
    controlAssessment,
    impactAssessment,
    actions: [
      {
        ...corrective[0],
        actionId: 'cap-0000',
        status: 'verified',
        completionEvidenceRefs: ['ev-prev-fix'],
      },
    ],
    recurrenceIndicators: [],
    outstandingRisks: [],
    supportingEvidenceRefs: ['ev-integrity-101'],
    reviewHistory: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    applicationOnlyDisclaimer: APPLICATION_POSTMORTEM_DISCLAIMER,
  };

  const postmortem: PostmortemRecord = {
    postmortemId: 'pm-2026-001',
    incidentId: 'inc-0001',
    status: 'draft',
    executiveSummary:
      'Application-level evidence integrity failure on wf-treasury-101 detected and remediated without ledger impact.',
    incidentScope: 'Mainnet treasury-policy@2.0.0 evidence pipeline (wf-treasury-101)',
    timeline,
    rootCauseCandidates: [confirmedCause, hypothesis, ...ruleCandidates.slice(0, 0)],
    contributingFactors,
    controlAssessment,
    impactAssessment,
    actions: [...corrective, preventive],
    recurrenceIndicators: [],
    outstandingRisks: ['External storage latency hypothesis remains unverified.'],
    supportingEvidenceRefs: ['ev-integrity-101', 'ev-sub-fail-101', 'ev-suspension-proof-1'],
    reviewHistory: [],
    createdAt: '2026-12-02T09:00:00.000Z',
    updatedAt: '2026-12-02T09:30:00.000Z',
    applicationOnlyDisclaimer: APPLICATION_POSTMORTEM_DISCLAIMER,
  };

  postmortem.recurrenceIndicators = analyzeRecurrence(postmortem, [previousPostmortem]);
  validatePostmortemRecord(postmortem);

  transitionPostmortemStatus(postmortem, 'under_review', undefined, '2026-12-02T10:00:00.000Z');
  transitionPostmortemStatus(
    postmortem,
    'approved',
    {
      reviewerId: 'lead-carol',
      role: 'compliance_lead',
      decision: 'approved',
      comment: 'Findings are evidence-backed and actions are assigned.',
      decidedAt: '2026-12-02T11:00:00.000Z',
    },
    '2026-12-02T11:00:00.000Z',
  );
  transitionPostmortemStatus(postmortem, 'published', undefined, '2026-12-02T11:05:00.000Z');

  console.log(formatPostmortemAsMarkdown(postmortem));
  console.log(`\nJSON Report length: ${exportPostmortemAsJson(postmortem).length} bytes`);
}

if (require.main === module) {
  runDemo();
}
