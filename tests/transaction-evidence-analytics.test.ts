import {
  AnalyticsValidationError,
  EvidenceRecord,
  ReportingPeriod,
  STANDARD_METRIC_DEFINITIONS,
  aggregateEvidence,
  analyzeEvidenceIntegrity,
  analyzeTrends,
  buildDashboardSummary,
  calculateDistributionMetric,
  calculateMinMaxAverageMetrics,
  calculatePercentageMetric,
  calculateRatioMetric,
  comparePeriods,
  comparePolicyVersions,
  computeStandardMetrics,
  createDemoEvidenceDataset,
  deduplicateEvidence,
  exportReportAsJson,
  filterEvidenceForReporting,
  findPolicyTransitionPoints,
  formatReportAsTerminal,
  generateAnalyticsReport,
  generateTimeSeries,
  validateEvidenceRecord,
  validateMetricDefinition,
  validateReportId,
  validateReportingPeriod,
} from '../examples/transaction-evidence-analytics';

function makeRecord(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    evidenceId: 'ev-1',
    workflowId: 'wf-1',
    workflowType: 'payment',
    environment: 'testnet',
    category: 'policy_evaluation',
    policyId: 'treasury-policy',
    policyVersion: '1.0.0',
    workflowStatus: 'confirmed',
    evaluationOutcome: 'approved',
    integrityStatus: 'valid',
    completenessScore: 1,
    retentionStatus: 'active',
    timestamp: '2026-12-01T10:00:00.000Z',
    processingDurationMs: 50,
    ledgerConfirmed: true,
    sensitivity: 'internal',
    ...overrides,
  };
}

const PERIOD_DEC_W1: ReportingPeriod = {
  start: '2026-11-30T00:00:00.000Z',
  end: '2026-12-07T00:00:00.000Z',
  label: '2026-W49',
};

describe('analytics model validation', () => {
  test('validates reportId, reportingPeriod, metricDefinition, and evidenceRecord', () => {
    expect(() => validateReportId('valid-report_01')).not.toThrow();
    expect(() => validateReportId('bad report id!')).toThrow(AnalyticsValidationError);

    expect(() => validateReportingPeriod(PERIOD_DEC_W1)).not.toThrow();
    expect(() =>
      validateReportingPeriod({
        start: '2026-12-07T00:00:00.000Z',
        end: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow(AnalyticsValidationError);
    expect(() =>
      validateReportingPeriod({
        start: '2025-01-01T00:00:00.000Z',
        end: '2026-12-31T00:00:00.000Z',
      }),
    ).toThrow(AnalyticsValidationError);

    expect(() =>
      validateMetricDefinition(STANDARD_METRIC_DEFINITIONS.policy_approval_rate),
    ).not.toThrow();
    expect(() => validateEvidenceRecord(makeRecord())).not.toThrow();
    expect(() => validateEvidenceRecord(makeRecord({ completenessScore: 1.5 }))).toThrow(
      AnalyticsValidationError,
    );
  });
});

describe('evidence deduplication and aggregation', () => {
  test('prevents duplicate evidence records from inflating counts and rates', () => {
    const records: EvidenceRecord[] = [
      makeRecord({ evidenceId: 'ev-1', workflowId: 'wf-1', evaluationOutcome: 'approved' }),
      makeRecord({ evidenceId: 'ev-1', workflowId: 'wf-1', evaluationOutcome: 'approved' }),
      makeRecord({ evidenceId: 'ev-2', workflowId: 'wf-2', evaluationOutcome: 'rejected' }),
    ];

    const deduped = deduplicateEvidence(records);
    expect(deduped.unique).toHaveLength(2);
    expect(deduped.duplicateCount).toBe(1);
    expect(deduped.duplicateIds).toEqual(['ev-1']);

    const agg = aggregateEvidence(records);
    expect(agg.uniqueRecordCount).toBe(2);
    expect(agg.uniqueWorkflowCount).toBe(2);

    const policyBuckets = agg.bucketsByDimension.policy_version;
    expect(policyBuckets).toHaveLength(1);
    expect(policyBuckets[0].approvalRate).toBe(50);
    expect(policyBuckets[0].rejectionRate).toBe(50);
  });

  test('aggregates by policy version and workflow type with source references', () => {
    const records: EvidenceRecord[] = [
      makeRecord({
        evidenceId: 'ev-a',
        workflowId: 'wf-a',
        workflowType: 'payment',
        policyVersion: '1.0.0',
        evaluationOutcome: 'approved',
      }),
      makeRecord({
        evidenceId: 'ev-b',
        workflowId: 'wf-b',
        workflowType: 'soroban_invoke',
        policyVersion: '2.0.0',
        evaluationOutcome: 'manual_review',
      }),
    ];

    const agg = aggregateEvidence(records, {
      dimensions: ['policy_version', 'workflow_type'],
    });
    expect(agg.bucketsByDimension.policy_version.map((b) => b.key)).toEqual([
      'treasury-policy@1.0.0',
      'treasury-policy@2.0.0',
    ]);
    expect(agg.bucketsByDimension.workflow_type.map((b) => b.key)).toEqual([
      'payment',
      'soroban_invoke',
    ]);
    expect(agg.bucketsByDimension.workflow_type[1].manualReviewRate).toBe(100);
    expect(agg.bucketsByDimension.workflow_type[1].sourceEvidenceIds).toEqual(['ev-b']);
  });
});

describe('metric calculation engine', () => {
  test('handles empty datasets safely without NaN or misleading averages', () => {
    const metrics = computeStandardMetrics([]);
    const totalWf = metrics.find((m) => m.definitionId === 'total_workflows_evaluated');
    const approval = metrics.find((m) => m.definitionId === 'policy_approval_rate');
    const duration = metrics.find((m) => m.definitionId === 'evaluation_duration_avg_ms');

    expect(totalWf?.value).toBe(0);
    expect(totalWf?.dataCompleteness).toBe('empty');
    expect(approval?.value).toBeNull();
    expect(approval?.insufficientSample).toBe(true);
    expect(duration?.value).toBeNull();
  });

  test('enforces percentage denominator rules and small-sample warnings', () => {
    const zeroDenom = calculatePercentageMetric(0, 0, 'policy_approval_rate', 'policy_evaluation', [], []);
    expect(zeroDenom.value).toBeNull();
    expect(zeroDenom.denominator).toBe(0);

    const smallSample = calculatePercentageMetric(
      2,
      3,
      'policy_approval_rate',
      'policy_evaluation',
      ['ev-1', 'ev-2'],
      ['wf-1', 'wf-2'],
      5,
    );
    expect(smallSample.value).toBe(66.67);
    expect(smallSample.insufficientSample).toBe(true);
    expect(smallSample.warnings.length).toBeGreaterThan(0);

    const ratio = calculateRatioMetric(3, 0, 'custom_ratio', 'policy_evaluation', [], []);
    expect(ratio.value).toBeNull();

    const stats = calculateMinMaxAverageMetrics(
      [
        { value: 10, evidenceId: 'e1', workflowId: 'w1' },
        { value: 30, evidenceId: 'e2', workflowId: 'w2' },
      ],
      'evaluation_duration_avg_ms',
      'policy_evaluation',
      5,
    );
    expect(stats.min.value).toBe(10);
    expect(stats.max.value).toBe(30);
    expect(stats.average.value).toBe(20);
    expect(stats.average.insufficientSample).toBe(true);

    const dist = calculateDistributionMetric(
      [makeRecord({ environment: 'testnet' }), makeRecord({ evidenceId: 'e2', environment: 'mainnet' })],
      (r) => r.environment,
      'env_dist',
      'policy_evaluation',
    );
    expect(dist.distribution).toEqual({ testnet: 1, mainnet: 1 });
  });
});

describe('time-series and period comparison', () => {
  test('generates daily, weekly, and monthly time series', () => {
    const records: EvidenceRecord[] = [
      makeRecord({ evidenceId: 'e1', workflowId: 'w1', timestamp: '2026-12-01T10:00:00.000Z' }),
      makeRecord({
        evidenceId: 'e2',
        workflowId: 'w2',
        timestamp: '2026-12-02T10:00:00.000Z',
        completenessScore: 0.5,
      }),
    ];

    const daily = generateTimeSeries(records, 'daily', PERIOD_DEC_W1);
    expect(daily).toHaveLength(2);
    expect(daily[0].bucketKey).toBe('2026-12-01');
    expect(daily[0].dataCompleteness).toBe('complete');
    expect(daily[1].bucketKey).toBe('2026-12-02');
    expect(daily[1].dataCompleteness).toBe('partial');

    const weekly = generateTimeSeries(records, 'weekly', PERIOD_DEC_W1);
    expect(weekly).toHaveLength(1);
    expect(weekly[0].bucketKey).toBe('2026-W49');

    const monthly = generateTimeSeries(records, 'monthly');
    expect(monthly).toHaveLength(1);
    expect(monthly[0].bucketKey).toBe('2026-12');
  });

  test('distinguishes observed shift from incomplete data in period comparisons', () => {
    const prevPeriod: ReportingPeriod = {
      start: '2026-11-23T00:00:00.000Z',
      end: '2026-11-30T00:00:00.000Z',
    };
    const prev = [
      makeRecord({ evidenceId: 'p1', workflowId: 'wp1', evaluationOutcome: 'approved', timestamp: '2026-11-24T00:00:00.000Z' }),
      makeRecord({ evidenceId: 'p2', workflowId: 'wp2', evaluationOutcome: 'approved', timestamp: '2026-11-25T00:00:00.000Z' }),
      makeRecord({ evidenceId: 'p3', workflowId: 'wp3', evaluationOutcome: 'approved', timestamp: '2026-11-26T00:00:00.000Z' }),
    ];
    const currIncomplete = [
      makeRecord({ evidenceId: 'c1', workflowId: 'wc1', evaluationOutcome: 'rejected', completenessScore: 0.4, timestamp: '2026-12-01T00:00:00.000Z' }),
      makeRecord({ evidenceId: 'c2', workflowId: 'wc2', evaluationOutcome: 'rejected', completenessScore: 0.5, timestamp: '2026-12-02T00:00:00.000Z' }),
      makeRecord({ evidenceId: 'c3', workflowId: 'wc3', evaluationOutcome: 'rejected', completenessScore: 0.6, timestamp: '2026-12-03T00:00:00.000Z' }),
    ];

    const inconclusive = comparePeriods(currIncomplete, prev, PERIOD_DEC_W1, prevPeriod);
    expect(inconclusive.changeAttribution).toBe('inconclusive_incomplete_data');
    expect(inconclusive.warnings.length).toBeGreaterThan(0);

    const currComplete = currIncomplete.map((r) => ({ ...r, completenessScore: 1 }));
    const observed = analyzeTrends(currComplete, 'daily', {
      period: PERIOD_DEC_W1,
      previousRecords: prev,
      previousPeriod: prevPeriod,
    });
    expect(observed.periodComparison?.changeAttribution).toBe('observed_shift');
  });
});

describe('policy version comparison', () => {
  test('compares policy versions, detects transitions, and warns on insufficient samples', () => {
    const records: EvidenceRecord[] = [
      makeRecord({ evidenceId: 'e1', workflowId: 'w1', policyVersion: '1.0.0', evaluationOutcome: 'approved', timestamp: '2026-12-01T01:00:00.000Z' }),
      makeRecord({ evidenceId: 'e2', workflowId: 'w2', policyVersion: '2.0.0', evaluationOutcome: 'rejected', timestamp: '2026-12-02T01:00:00.000Z' }),
    ];

    const cmp = comparePolicyVersions(
      records,
      { policyId: 'treasury-policy', version: '1.0.0' },
      { policyId: 'treasury-policy', version: '2.0.0' },
      { minComparableSampleSize: 5 },
    );

    expect(cmp.basePolicy.sampleSize).toBe(1);
    expect(cmp.targetPolicy.sampleSize).toBe(1);
    expect(cmp.deltas.approvalRateDelta).toBe(-100);
    expect(cmp.comparable).toBe(false);
    expect(cmp.comparabilityWarnings.length).toBeGreaterThan(0);
    expect(cmp.transitionPoints).toHaveLength(1);
    expect(findPolicyTransitionPoints(records)).toHaveLength(1);
  });
});

describe('evidence integrity analytics', () => {
  test('distinguishes invalid failures from missing verification and unverifiable records', () => {
    const records: EvidenceRecord[] = [
      makeRecord({ evidenceId: 'e1', workflowId: 'wf-fail', integrityStatus: 'invalid', retentionStatus: 'preservation_hold', preservationHold: true }),
      makeRecord({ evidenceId: 'e2', workflowId: 'wf-fail', integrityStatus: 'invalid', retentionStatus: 'archived', archivalAction: 'archived' }),
      makeRecord({ evidenceId: 'e3', workflowId: 'wf-miss', integrityStatus: 'missing_verification', retentionStatus: 'restored', archivalAction: 'restored' }),
      makeRecord({ evidenceId: 'e4', workflowId: 'wf-unv', integrityStatus: 'unverifiable', retentionStatus: 'expiring_soon' }),
    ];

    const summary = analyzeEvidenceIntegrity(records);
    expect(summary.integrityFailureCount).toBe(2);
    expect(summary.missingVerificationCount).toBe(1);
    expect(summary.breakdown.unverifiable).toBe(1);
    expect(summary.repeatedFailures).toHaveLength(1);
    expect(summary.repeatedFailures[0].workflowId).toBe('wf-fail');
    expect(summary.archivalActivity).toEqual({ archivedCount: 1, restoredCount: 1 });
    expect(summary.retentionSummary.preservationHoldCount).toBe(1);
    expect(summary.failureEvidenceIds).toEqual(['e1', 'e2']);
    expect(summary.missingVerificationEvidenceIds).toEqual(['e3']);
  });
});

describe('reporting filters, access control, and report generation', () => {
  test('enforces role-based sensitivity, excludes sensitive fields, and exports JSON & terminal reports', () => {
    const { currentPeriod, previousPeriod, currentRecords, previousRecords } =
      createDemoEvidenceDataset();

    const filteredViewer = filterEvidenceForReporting(
      currentRecords,
      { period: currentPeriod },
      { actorId: 'viewer-bob', role: 'viewer' },
    );
    // Only `public` records are visible to viewer
    expect(filteredViewer.authorizedRecords.every((r) => r.sensitivity === 'public')).toBe(true);
    expect(filteredViewer.excludedByAccessCount).toBeGreaterThan(0);

    const summary = buildDashboardSummary(currentRecords, {
      reportId: 'test-report-500',
      generatedAt: '2026-12-07T00:00:00.000Z',
      period: currentPeriod,
      access: { actorId: 'auditor-alice', role: 'auditor' },
      interval: 'daily',
      policyComparisonPairs: [
        [
          { policyId: 'treasury-policy', version: '1.0.0' },
          { policyId: 'treasury-policy', version: '2.0.0' },
        ],
      ],
      previousPeriodRecords: previousRecords,
      previousPeriod,
    });

    const report = generateAnalyticsReport(summary);
    const json = exportReportAsJson(report);
    const terminal = formatReportAsTerminal(report);

    // Sensitive fields and secret seeds must never appear in exported JSON or terminal output
    expect(json).not.toContain('DO_NOT_EXPORT');
    expect(json).not.toContain('CONFIDENTIAL-ACCT-991');
    expect(json).not.toContain('SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(terminal).toContain('STELLAR TRANSACTION WORKFLOW COMPLIANCE EVIDENCE ANALYTICS REPORT');
    expect(terminal).toContain('Ledger Outcome Reference');
    expect(report.summary.applicationVsLedgerNotice).toContain('do NOT prove Stellar transaction execution');
    expect(report.selectedEvidenceReferences.length).toBeGreaterThan(0);
  });
});
