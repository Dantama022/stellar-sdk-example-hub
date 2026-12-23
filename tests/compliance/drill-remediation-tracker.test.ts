import {
  InvalidRemediationTransitionError,
  createRemediationFromClassification,
  linkDrillToRemediation,
  summarizeRemediationBacklog,
  transitionRemediationStatus,
} from '../../examples/compliance/drill-remediation-tracker';

describe('ISSUE-549 Drill Remediation Tracker', () => {
  const sampleCls = {
    classificationId: 'cls-1',
    drillId: 'drill-1',
    scenarioId: 'scenario-rto-overrun',
    phase: 'rto_measurement' as const,
    issueCode: 'rto_breached',
    category: 'rto_breach' as const,
    severity: 'critical' as const,
    fingerprint: 'rto_breach:rto_measurement:rto_breached',
    expectedByScenario: false,
    rootCauseHint: 'Slow restore',
    recommendedAction: 'Optimize restore I/O',
    message: 'RTO exceeded target',
  };

  test('enforces lifecycle transitions and requires verificationDrillId for follow_up_drill verification', () => {
    let rem = createRemediationFromClassification({
      remediationId: 'rem-1',
      title: 'Fix restore throughput',
      owner: 'bob',
      targetCompletionDate: '2026-12-30T00:00:00.000Z',
      createdAt: '2026-12-22T12:00:00.000Z',
      classification: sampleCls,
    });

    expect(() =>
      transitionRemediationStatus(rem, {
        nextStatus: 'closed',
        changedBy: 'bob',
        changedAt: '2026-12-22T12:05:00.000Z',
        note: 'skip steps',
      }),
    ).toThrow(InvalidRemediationTransitionError);

    rem = transitionRemediationStatus(rem, {
      nextStatus: 'in_progress',
      changedBy: 'bob',
      changedAt: '2026-12-22T12:10:00.000Z',
      note: 'Started work',
    });
    rem = transitionRemediationStatus(rem, {
      nextStatus: 'implemented',
      changedBy: 'bob',
      changedAt: '2026-12-22T12:30:00.000Z',
      note: 'Deployed patch',
    });

    expect(() =>
      transitionRemediationStatus(rem, {
        nextStatus: 'verified',
        changedBy: 'alice',
        changedAt: '2026-12-22T12:40:00.000Z',
        note: 'No drill reference',
      }),
    ).toThrow(InvalidRemediationTransitionError);

    rem = transitionRemediationStatus(rem, {
      nextStatus: 'verified',
      changedBy: 'alice',
      changedAt: '2026-12-22T12:45:00.000Z',
      note: 'Verified by follow-up drill',
      verificationDrillId: 'drill-verify-1',
    });
    rem = linkDrillToRemediation(rem, 'drill-extra-1', '2026-12-22T12:50:00.000Z', 'alice');

    expect(rem.status).toBe('verified');
    expect(rem.linkedDrillIds).toContain('drill-verify-1');
    expect(rem.linkedDrillIds).toContain('drill-extra-1');
    expect(summarizeRemediationBacklog([rem]).unresolvedCriticalCount).toBe(0);
  });
});