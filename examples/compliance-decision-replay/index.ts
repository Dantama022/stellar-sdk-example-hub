import { analyzeConsistency } from './consistency-analyzer';
import { replayHistoricalDecision } from './deterministic-evaluator';
import { HistoricalDecisionStore } from './historical-decision-store';
import { PolicySnapshotLoader } from './policy-snapshot-loader';
import { ReplayAuditLog } from './replay-audit';
import { computePolicyChecksum } from './replay-model';
import { formatConsistencyReportMarkdown } from './report-generator';
import {
  HistoricalConsistencyReport,
  HistoricalDecisionRecord,
  PolicySnapshot,
  ReplayExecutionResult,
} from './types';

export function runComplianceDecisionReplayDemo(): HistoricalConsistencyReport {
  const basePolicyBody = {
    policyId: 'STELLAR-COMPLIANCE-CORE',
    version: '1.0.0',
    evaluatorVersion: '1.0.0',
    deprecated: false,
    maxAmountWithoutApproval: 5000,
    minSignersRequired: 2,
    requiredEvidenceTypes: ['KYC_VERIFIED'],
  };
  const policyV1: PolicySnapshot = {
    ...basePolicyBody,
    checksum: computePolicyChecksum(basePolicyBody),
  };

  const policyLoader = new PolicySnapshotLoader([policyV1]);

  const records: HistoricalDecisionRecord[] = [
    {
      decisionId: 'DEC-001',
      workflowId: 'WF-101',
      transactionReference: 'TX-REF-101',
      originalPolicyId: 'STELLAR-COMPLIANCE-CORE',
      originalPolicyVersion: '1.0.0',
      evaluatorVersion: '1.0.0',
      inputSnapshot: {
        workflowId: 'WF-101',
        transactionReference: 'TX-REF-101',
        operationCategory: 'PAYMENT',
        network: 'PUBLIC',
        amountXlm: 1000,
        signerCount: 2,
        evidenceReferences: ['KYC_VERIFIED'],
        complete: true,
      },
      originalOutcome: 'ALLOWED',
      triggeredRuleIds: [],
      originalExplanation: 'All historical policy checks passed.',
      originalTimestamp: '2026-11-01T10:00:00.000Z',
    },
    {
      decisionId: 'DEC-002',
      workflowId: 'WF-102',
      transactionReference: 'TX-REF-102',
      originalPolicyId: 'STELLAR-COMPLIANCE-CORE',
      originalPolicyVersion: '1.0.0',
      evaluatorVersion: '1.0.0',
      inputSnapshot: {
        workflowId: 'WF-102',
        transactionReference: 'TX-REF-102',
        operationCategory: 'PAYMENT',
        network: 'PUBLIC',
        amountXlm: 8000,
        signerCount: 2,
        evidenceReferences: ['KYC_VERIFIED'],
        complete: true,
      },
      originalOutcome: 'REQUIRES_ADDITIONAL_APPROVAL',
      triggeredRuleIds: ['RULE-AMOUNT-LIMIT'],
      originalExplanation: 'Legacy wording: amount exceeded 5000 XLM.',
      originalTimestamp: '2026-11-02T10:00:00.000Z',
    },
    {
      decisionId: 'DEC-003',
      workflowId: 'WF-103',
      transactionReference: 'TX-REF-103',
      originalPolicyId: 'STELLAR-COMPLIANCE-CORE',
      originalPolicyVersion: '1.0.0',
      evaluatorVersion: '1.0.0',
      inputSnapshot: {
        workflowId: 'WF-103',
        transactionReference: 'TX-REF-103',
        operationCategory: 'PAYMENT',
        network: 'PUBLIC',
        amountXlm: 100,
        signerCount: 1,
        evidenceReferences: ['KYC_VERIFIED'],
        complete: true,
      },
      originalOutcome: 'ALLOWED',
      triggeredRuleIds: [],
      originalExplanation: 'Manually overridden without policy record.',
      originalTimestamp: '2026-11-03T10:00:00.000Z',
    },
    {
      decisionId: 'DEC-004',
      workflowId: 'WF-104',
      transactionReference: 'TX-REF-104',
      originalPolicyId: 'STELLAR-COMPLIANCE-CORE',
      originalPolicyVersion: '0.9.0-missing',
      evaluatorVersion: '1.0.0',
      inputSnapshot: {
        workflowId: 'WF-104',
        transactionReference: 'TX-REF-104',
        operationCategory: 'PAYMENT',
        network: 'PUBLIC',
        amountXlm: 500,
        signerCount: 2,
        evidenceReferences: ['KYC_VERIFIED'],
        complete: true,
      },
      originalOutcome: 'ALLOWED',
      triggeredRuleIds: [],
      originalExplanation: 'All historical policy checks passed.',
      originalTimestamp: '2026-11-04T10:00:00.000Z',
    },
  ];

  const store = new HistoricalDecisionStore(records);
  const auditLog = new ReplayAuditLog();
  const timestamp = '2026-12-22T14:58:00.000Z';

  const results: ReplayExecutionResult[] = store.listAll().map((rec, idx) => {
    const execId = `RPL-${idx + 1}`;
    const res = replayHistoricalDecision(rec, policyLoader, execId, timestamp);
    auditLog.record(execId, rec.decisionId, 'compliance-auditor-1', res.status, timestamp);
    return res;
  });

  return {
    reportId: 'CONSISTENCY-2026-12-22-001',
    generatedAt: timestamp,
    metrics: analyzeConsistency(results),
    results,
    auditTrail: auditLog.getEntries(),
  };
}

if (require.main === module) {
  const report = runComplianceDecisionReplayDemo();
  console.log(formatConsistencyReportMarkdown(report));
}
