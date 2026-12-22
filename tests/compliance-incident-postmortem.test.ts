import {
  APPLICATION_POSTMORTEM_DISCLAIMER,
  ActionTracker,
  PostmortemRecord,
  PostmortemValidationError,
  RawTimelineEvent,
  analyzeContributingFactors,
  analyzeControls,
  analyzeRecurrence,
  assessImpact,
  createRootCauseCandidate,
  exportPostmortemAsJson,
  formatPostmortemAsMarkdown,
  reconstructTimeline,
  transitionPostmortemStatus,
  validatePostmortemRecord,
} from '../examples/compliance-incident-postmortem';

function makeRawEvent(overrides: Partial<RawTimelineEvent> = {}): RawTimelineEvent {
  return {
    eventId: 'ev-1',
    sourceKind: 'workflow_event',
    sourceRecordId: 'wf-1',
    occurredAt: '2026-12-01T10:00:00.000Z',
    summary: 'Workflow event',
    evidenceRefs: ['ref-1'],
    ...overrides,
  };
}

describe('postmortem model validation and status transitions', () => {
  test('validates postmortem IDs, invariants, and status transitions', () => {
    const timeline = reconstructTimeline('inc-1', [makeRawEvent()]);
    const controls = analyzeControls([], timeline);
    const impact = assessImpact(timeline, controls);

    const invalidPm: PostmortemRecord = {
      postmortemId: 'pm-1',
      incidentId: 'inc-1',
      status: 'draft',
      executiveSummary: 'Summary',
      incidentScope: 'Scope',
      timeline,
      rootCauseCandidates: [
        {
          candidateId: 'rc-1',
          category: 'unknown_or_undetermined',
          explanation: 'Unsupported',
          supportingEvidenceRefs: [],
          contradictoryEvidenceRefs: [],
          investigatorId: 'alice',
          conclusion: 'confirmed',
          verifiedFact: true, // invalid without supportingEvidenceRefs
          reasoningHistory: [],
        },
      ],
      contributingFactors: [],
      controlAssessment: controls,
      impactAssessment: impact,
      actions: [],
      recurrenceIndicators: [],
      outstandingRisks: [],
      supportingEvidenceRefs: [],
      reviewHistory: [],
      createdAt: '2026-12-01T11:00:00.000Z',
      updatedAt: '2026-12-01T11:00:00.000Z',
      applicationOnlyDisclaimer: APPLICATION_POSTMORTEM_DISCLAIMER,
    };

    expect(() => validatePostmortemRecord(invalidPm)).toThrow(PostmortemValidationError);
    invalidPm.rootCauseCandidates = [];
    expect(() => validatePostmortemRecord(invalidPm)).not.toThrow();

    expect(() =>
      transitionPostmortemStatus(invalidPm, 'approved', undefined, '2026-12-01T11:05:00.000Z'),
    ).toThrow(PostmortemValidationError);
  });
});

describe('timeline reconstruction', () => {
  test('normalizes timestamps, deduplicates, handles out-of-order arrivals, and detects missing intervals', () => {
    const raw: RawTimelineEvent[] = [
      makeRawEvent({
        eventId: 'e2',
        occurredAt: '2026-12-01T12:00:00+01:00', // 11:00:00Z
        ingestedAt: '2026-12-01T11:05:00.000Z',
        summary: 'Second event arriving first',
      }),
      makeRawEvent({
        eventId: 'e1',
        occurredAt: '2026-12-01T10:00:00.000Z', // 10:00:00Z (60m gap before e2)
        summary: 'First event arriving second',
      }),
      makeRawEvent({
        eventId: 'e1', // duplicate
        occurredAt: '2026-12-01T10:00:00.000Z',
      }),
    ];

    const timeline = reconstructTimeline('inc-1', raw, { maxGapThresholdMs: 30 * 60 * 1000 });
    expect(timeline.events.map((e) => e.eventId)).toEqual(['e1', 'e2']);
    expect(timeline.events[1].occurredAtNormalized).toBe('2026-12-01T11:00:00.000Z');
    expect(timeline.events[1].originalOccurredAt).toBe('2026-12-01T12:00:00+01:00');
    expect(timeline.events[1].ingestionLagMs).toBe(5 * 60 * 1000);
    expect(timeline.duplicateEventIdsRemoved).toEqual(['e1']);
    expect(timeline.outOfOrderCount).toBe(1);
    expect(timeline.missingIntervals).toHaveLength(1);
  });
});

describe('root cause, contributing factors, controls, and impact', () => {
  test('prevents unsupported conclusions from being marked as verified facts', () => {
    const unsupported = createRootCauseCandidate({
      candidateId: 'rc-unsup',
      category: 'operational_process_failure',
      explanation: 'Operator mistake suspected',
      supportingEvidenceRefs: [],
      investigatorId: 'alice',
      requestedConclusion: 'confirmed',
      timestamp: '2026-12-01T12:00:00.000Z',
    });
    expect(unsupported.verifiedFact).toBe(false);
    expect(unsupported.conclusion).toBe('possible');

    const contradicted = createRootCauseCandidate({
      candidateId: 'rc-contra',
      category: 'application_configuration_error',
      explanation: 'Config mismatch',
      supportingEvidenceRefs: ['ev-1'],
      contradictoryEvidenceRefs: ['ev-2'],
      investigatorId: 'alice',
      requestedConclusion: 'confirmed',
      timestamp: '2026-12-01T12:00:00.000Z',
    });
    expect(contradicted.verifiedFact).toBe(false);
    expect(contradicted.conclusion).toBe('probable');

    const confirmed = createRootCauseCandidate({
      candidateId: 'rc-ok',
      category: 'evidence_collection_failure',
      explanation: 'Hash pipeline dropped checkpoint',
      supportingEvidenceRefs: ['ev-1'],
      investigatorId: 'alice',
      requestedConclusion: 'confirmed',
      timestamp: '2026-12-01T12:00:00.000Z',
    });
    expect(confirmed.verifiedFact).toBe(true);
    expect(confirmed.conclusion).toBe('confirmed');
  });

  test('analyzes contributing factors, control failures, and confirmed vs estimated impact', () => {
    const timeline = reconstructTimeline('inc-2', [
      makeRawEvent({
        eventId: 'e1',
        sourceKind: 'workflow_event',
        occurredAt: '2026-12-01T10:00:00.000Z',
        workflowId: 'wf-1',
        policyId: 'p1',
        policyVersion: '2.0.0',
        controlId: 'ctrl-1',
        outcome: 'failed',
      }),
      makeRawEvent({
        eventId: 'e2',
        sourceKind: 'workflow_event',
        occurredAt: '2026-12-01T10:01:00.000Z',
        workflowId: 'wf-1',
        outcome: 'failed',
      }),
      makeRawEvent({
        eventId: 'e3',
        sourceKind: 'alert',
        occurredAt: '2026-12-01T10:10:00.000Z',
        controlId: 'ctrl-2',
        outcome: 'succeeded',
      }),
    ]);

    const factors = analyzeContributingFactors(timeline);
    expect(factors.every((f) => f.isDirectCause === false)).toBe(true);
    expect(factors.some((f) => f.kind === 'repeated_failure')).toBe(true);
    expect(factors.some((f) => f.kind === 'delayed_detection_or_escalation')).toBe(true);

    const controls = analyzeControls(
      [
        {
          controlId: 'ctrl-1',
          controlName: 'Integrity Check',
          expectedBehavior: 'Pass',
          policyRefs: ['p1'],
        },
        {
          controlId: 'ctrl-2',
          controlName: 'Alerting',
          expectedBehavior: 'Alert',
          policyRefs: ['r1'],
        },
        {
          controlId: 'ctrl-missing',
          controlName: 'Missing Control',
          expectedBehavior: 'Log',
          policyRefs: ['p1'],
        },
      ],
      timeline,
    );
    expect(controls.failed).toBe(1);
    expect(controls.operatedCorrectly).toBe(1);
    expect(controls.insufficientEvidence).toBe(1);

    const impact = assessImpact(timeline, controls, { remediationEffortHours: 3 });
    expect(impact.confirmedCount).toBeGreaterThan(0);
    expect(impact.estimatedCount).toBeGreaterThan(0);
  });
});

describe('action tracking, recurrence, and report generation', () => {
  test('tracks corrective actions, detects overdue items, analyzes recurrence, and exports Markdown & JSON', () => {
    const tracker = new ActionTracker();
    const confirmed = createRootCauseCandidate({
      candidateId: 'rc-1',
      category: 'evidence_collection_failure',
      explanation: 'Pipeline dropped checkpoint',
      supportingEvidenceRefs: ['ev-1'],
      investigatorId: 'alice',
      requestedConclusion: 'confirmed',
      timestamp: '2026-12-01T12:00:00.000Z',
    });

    const actions = tracker.generateCorrectiveRecommendations(
      [confirmed],
      'bob',
      '2026-12-05T00:00:00.000Z',
    );
    expect(actions).toHaveLength(1);
    expect(tracker.detectOverdueActions(actions, '2026-12-06T00:00:00.000Z')).toHaveLength(1);

    tracker.updateStatus(actions[0], 'completed', ['ev-fix-1']);
    tracker.verifyAction(actions[0], 'carol', '2026-12-04T00:00:00.000Z');
    expect(actions[0].status).toBe('verified');

    const timeline = reconstructTimeline('inc-curr', [
      makeRawEvent({
        eventId: 'e1',
        workflowComponent: 'evidence-pipeline',
        controlId: 'ctrl-1',
        outcome: 'failed',
      }),
    ]);
    const controls = analyzeControls(
      [{ controlId: 'ctrl-1', controlName: 'C1', expectedBehavior: 'Ok', policyRefs: ['p1'] }],
      timeline,
    );
    const impact = assessImpact(timeline, controls);

    const prevPm: PostmortemRecord = {
      postmortemId: 'pm-prev',
      incidentId: 'inc-prev',
      status: 'published',
      executiveSummary: 'Prev',
      incidentScope: 'Scope',
      timeline,
      rootCauseCandidates: [confirmed],
      contributingFactors: [],
      controlAssessment: controls,
      impactAssessment: impact,
      actions,
      recurrenceIndicators: [],
      outstandingRisks: [],
      supportingEvidenceRefs: ['ev-1'],
      reviewHistory: [],
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-02T00:00:00.000Z',
      applicationOnlyDisclaimer: APPLICATION_POSTMORTEM_DISCLAIMER,
    };

    const currPm: PostmortemRecord = {
      ...prevPm,
      postmortemId: 'pm-curr',
      incidentId: 'inc-curr',
      actions: [],
      recurrenceIndicators: [],
    };
    currPm.recurrenceIndicators = analyzeRecurrence(currPm, [prevPm]);
    expect(currPm.recurrenceIndicators).toHaveLength(1);
    expect(currPm.recurrenceIndicators[0].recurrenceAfterCorrectiveAction).toBe(true);

    const md = formatPostmortemAsMarkdown(currPm);
    const json = exportPostmortemAsJson(currPm);
    expect(md).toContain('# Postmortem Report: pm-curr');
    expect(md).toContain('## 4. Confirmed Findings');
    expect(json).toContain('"postmortemId": "pm-curr"');
  });
});
