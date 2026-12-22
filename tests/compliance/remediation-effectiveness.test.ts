import { evaluateRemediationEffectiveness } from '../../examples/compliance/remediation-effectiveness';
import { monitorRegression } from '../../examples/compliance/qa-regression-monitor';
import { QAFindingRecord } from '../../examples/compliance/types';

describe('ISSUE-528 Remediation Effectiveness & Regression Monitoring', () => {
  test('insufficient observations prevent declaring effectiveness', () => {
    const result = evaluateRemediationEffectiveness({
      actionId: 'cap-1',
      preRemediationFindings: [{}, {}, {}] as QAFindingRecord[],
      postRemediationFindings: [{}] as QAFindingRecord[],
      observationWindowDays: 30,
      minObservationsRequired: 5,
      successCriteria: {
        maxAllowableRecurrenceRate: 0.1,
        zeroCriticalFindings: true,
      },
    });

    expect(result.insufficientObservations).toBe(true);
    expect(result.isEffective).toBe(false);
  });

  test('detects regression and alerts when thresholds exceeded', () => {
    const newFindings: QAFindingRecord[] = [
      {
        findingId: 'f-new-1',
        samplingRunRef: 'run-2',
        evidenceCategory: 'transaction_record',
        severity: 'high',
        category: 'hash_mismatch',
        observedAt: '2026-06-01T00:00:00.000Z',
        description: 'recurrence',
      },
    ];

    const alerts = monitorRegression(newFindings, [
      {
        investigationId: 'inv-001',
        relatedFindingIds: ['f-old-1'],
        samplingRunRefs: ['run-1'],
        evidenceCategory: 'transaction_record',
        rootCauseCategory: 'incorrect_implementation',
        status: 'closed',
        contributingFactors: [],
        supportingEvidenceRefs: ['ev-1'],
        investigationOwner: 'alice',
        analysisTimestamp: '2026-01-01T00:00:00.000Z',
        verificationStatus: 'verified',
      },
    ]);

    expect(alerts.length).toBe(1);
    expect(alerts[0].severity).toBe('high');
  });
});
