/**
 * Stellar Transaction Workflow Compliance Evidence Analytics & Reporting Dashboard (ISSUE-500).
 *
 * Run: npx ts-node examples/transaction-evidence-analytics/index.ts
 */
import { buildDashboardSummary } from './dashboard-summary';
import { aggregateEvidence } from './evidence-aggregator';
import {
  exportReportAsJson,
  formatReportAsTerminal,
  generateAnalyticsReport,
} from './report-generator';
import { analyzeTrends } from './trend-analyzer';
import { AccessContext, EvidenceRecord, ReportingPeriod } from './types';

export * from './types';
export * from './analytics-model';
export * from './evidence-aggregator';
export * from './metric-calculator';
export * from './trend-analyzer';
export * from './policy-comparator';
export * from './integrity-analytics';
export * from './access-filter';
export * from './dashboard-summary';
export * from './report-generator';

export function createDemoEvidenceDataset(): {
  previousPeriod: ReportingPeriod;
  currentPeriod: ReportingPeriod;
  previousRecords: EvidenceRecord[];
  currentRecords: EvidenceRecord[];
} {
  const previousPeriod: ReportingPeriod = {
    start: '2026-11-23T00:00:00.000Z',
    end: '2026-11-30T00:00:00.000Z',
    label: '2026-W48 (Baseline)',
  };

  const currentPeriod: ReportingPeriod = {
    start: '2026-11-30T00:00:00.000Z',
    end: '2026-12-07T00:00:00.000Z',
    label: '2026-W49 (Current)',
  };

  const previousRecords: EvidenceRecord[] = [
    {
      evidenceId: 'ev-prev-1',
      workflowId: 'wf-prev-1',
      workflowType: 'payment',
      environment: 'testnet',
      category: 'policy_evaluation',
      policyId: 'treasury-policy',
      policyVersion: '1.0.0',
      workflowStatus: 'confirmed',
      evaluationOutcome: 'approved',
      integrityStatus: 'valid',
      completenessScore: 1,
      retentionStatus: 'archived',
      archivalAction: 'archived',
      timestamp: '2026-11-24T10:00:00.000Z',
      processingDurationMs: 42,
      ledgerConfirmed: true,
      sensitivity: 'internal',
      accessEventsCount: 2,
    },
    {
      evidenceId: 'ev-prev-2',
      workflowId: 'wf-prev-2',
      workflowType: 'payment',
      environment: 'testnet',
      category: 'policy_evaluation',
      policyId: 'treasury-policy',
      policyVersion: '1.0.0',
      workflowStatus: 'rejected',
      evaluationOutcome: 'rejected',
      integrityStatus: 'valid',
      completenessScore: 1,
      retentionStatus: 'active',
      timestamp: '2026-11-25T11:00:00.000Z',
      processingDurationMs: 35,
      sensitivity: 'internal',
      accessEventsCount: 1,
    },
    {
      evidenceId: 'ev-prev-3',
      workflowId: 'wf-prev-3',
      workflowType: 'soroban_invoke',
      environment: 'mainnet',
      category: 'authorization',
      policyId: 'treasury-policy',
      policyVersion: '1.0.0',
      workflowStatus: 'confirmed',
      evaluationOutcome: 'approved',
      integrityStatus: 'valid',
      completenessScore: 1,
      retentionStatus: 'preservation_hold',
      preservationHold: true,
      timestamp: '2026-11-27T14:00:00.000Z',
      processingDurationMs: 65,
      ledgerConfirmed: true,
      sensitivity: 'restricted',
      accessEventsCount: 4,
    },
  ];

  const currentRecords: EvidenceRecord[] = [
    {
      evidenceId: 'ev-curr-1',
      workflowId: 'wf-curr-1',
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
      timestamp: '2026-11-30T09:00:00.000Z',
      processingDurationMs: 40,
      ledgerConfirmed: true,
      sensitivity: 'public',
      accessEventsCount: 3,
      metadata: { operatorNote: 'routine transfer', secretKey: 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
      sensitiveDetails: { rawSignerSeed: 'DO_NOT_EXPORT' },
    },
    // Intentional duplicate record ID to demonstrate deduplication safety
    {
      evidenceId: 'ev-curr-1',
      workflowId: 'wf-curr-1',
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
      timestamp: '2026-11-30T09:00:00.000Z',
      processingDurationMs: 40,
      ledgerConfirmed: true,
      sensitivity: 'public',
    },
    {
      evidenceId: 'ev-curr-2',
      workflowId: 'wf-curr-2',
      workflowType: 'payment',
      environment: 'mainnet',
      category: 'policy_evaluation',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      workflowStatus: 'confirmed',
      evaluationOutcome: 'approved',
      integrityStatus: 'valid',
      completenessScore: 1,
      retentionStatus: 'restored',
      archivalAction: 'restored',
      timestamp: '2026-12-01T12:00:00.000Z',
      processingDurationMs: 55,
      ledgerConfirmed: true,
      sensitivity: 'internal',
      accessEventsCount: 5,
    },
    {
      evidenceId: 'ev-curr-3',
      workflowId: 'wf-curr-3',
      workflowType: 'soroban_invoke',
      environment: 'mainnet',
      category: 'authorization',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      workflowStatus: 'evaluated',
      evaluationOutcome: 'manual_review',
      integrityStatus: 'valid',
      completenessScore: 1,
      retentionStatus: 'preservation_hold',
      preservationHold: true,
      timestamp: '2026-12-02T15:30:00.000Z',
      processingDurationMs: 88,
      sensitivity: 'internal',
      accessEventsCount: 6,
      unauthorizedAccessAttempts: 1,
    },
    {
      evidenceId: 'ev-curr-4',
      workflowId: 'wf-curr-4',
      workflowType: 'multisig_approval',
      environment: 'testnet',
      category: 'evidence_integrity',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      workflowStatus: 'rejected',
      evaluationOutcome: 'rejected',
      integrityStatus: 'invalid',
      completenessScore: 0.75,
      missingCategories: ['ledger_outcome'],
      retentionStatus: 'active',
      timestamp: '2026-12-03T16:00:00.000Z',
      processingDurationMs: 50,
      sensitivity: 'internal',
      accessEventsCount: 2,
    },
    {
      evidenceId: 'ev-curr-5',
      workflowId: 'wf-curr-4',
      workflowType: 'multisig_approval',
      environment: 'testnet',
      category: 'evidence_integrity',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      workflowStatus: 'failed',
      evaluationOutcome: 'indeterminate',
      integrityStatus: 'invalid',
      completenessScore: 0.5,
      missingCategories: ['authorization', 'ledger_outcome'],
      retentionStatus: 'expiring_soon',
      timestamp: '2026-12-03T16:05:00.000Z',
      processingDurationMs: 72,
      sensitivity: 'internal',
    },
    {
      evidenceId: 'ev-curr-6',
      workflowId: 'wf-curr-5',
      workflowType: 'trustline',
      environment: 'testnet',
      category: 'transaction_submission',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      workflowStatus: 'submitted',
      evaluationOutcome: 'approved',
      integrityStatus: 'missing_verification',
      completenessScore: 0.6,
      missingCategories: ['evidence_integrity'],
      retentionStatus: 'active',
      timestamp: '2026-12-05T10:00:00.000Z',
      processingDurationMs: 48,
      ledgerConfirmed: false,
      sensitivity: 'internal',
    },
    {
      evidenceId: 'ev-curr-7',
      workflowId: 'wf-curr-6',
      workflowType: 'payment',
      environment: 'mainnet',
      category: 'ledger_outcome',
      policyId: 'treasury-policy',
      policyVersion: '2.0.0',
      workflowStatus: 'confirmed',
      evaluationOutcome: 'approved',
      integrityStatus: 'valid',
      completenessScore: 1,
      retentionStatus: 'archived',
      archivalAction: 'archived',
      timestamp: '2026-12-06T08:00:00.000Z',
      processingDurationMs: 39,
      ledgerConfirmed: true,
      sensitivity: 'restricted',
      accessEventsCount: 3,
      sensitiveDetails: { customerAccountRef: 'CONFIDENTIAL-ACCT-991' },
    },
  ];

  return { previousPeriod, currentPeriod, previousRecords, currentRecords };
}

export function runDemo(): void {
  const { previousPeriod, currentPeriod, previousRecords, currentRecords } =
    createDemoEvidenceDataset();

  const auditorAccess: AccessContext = {
    actorId: 'auditor-alice',
    role: 'auditor',
  };

  const summary = buildDashboardSummary(currentRecords, {
    reportId: 'demo-compliance-dashboard-2026w49',
    generatedAt: '2026-12-07T00:05:00.000Z',
    period: currentPeriod,
    access: auditorAccess,
    interval: 'daily',
    minSampleSize: 5,
    policyComparisonPairs: [
      [
        { policyId: 'treasury-policy', version: '1.0.0' },
        { policyId: 'treasury-policy', version: '2.0.0' },
      ],
    ],
    previousPeriodRecords: previousRecords,
    previousPeriod,
  });

  const weeklyTrend = analyzeTrends(currentRecords, 'weekly', { period: currentPeriod });
  const envAggregation = aggregateEvidence(currentRecords, { dimensions: ['environment'] });
  const report = generateAnalyticsReport(summary);

  console.log(formatReportAsTerminal(report));
  console.log('\n--- Weekly Aggregation Preview ---');
  for (const pt of weeklyTrend.points) {
    console.log(
      `  Week ${pt.bucketKey}: workflows=${pt.workflowCount}, completeness=${pt.evidenceCompletenessRate}%, state=${pt.dataCompleteness}`,
    );
  }
  console.log('\n--- Environment Breakdown ---');
  for (const bucket of envAggregation.bucketsByDimension.environment) {
    console.log(
      `  ${bucket.key}: records=${bucket.totalRecords}, workflows=${bucket.uniqueWorkflowCount}, approvalRate=${bucket.approvalRate ?? 'N/A'}%`,
    );
  }

  const jsonExport = exportReportAsJson(report);
  console.log(`\nJSON Export size: ${jsonExport.length} bytes`);
}

if (require.main === module) {
  runDemo();
}
