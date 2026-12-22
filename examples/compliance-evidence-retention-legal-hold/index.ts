import { DeletionGate } from './deletion-gate';
import { LegalHoldManager } from './legal-hold-manager';
import {
  formatRetentionReportAsJson,
  formatRetentionReportAsMarkdown,
  RetentionReport,
} from './report-generator';
import {
  APPLICATION_ONLY_DISCLAIMER,
  DEFAULT_DELETION_REQUIREMENTS,
  DEFAULT_RETENTION_POLICIES,
  RetentionPolicyRegistry,
} from './retention-policy';
import { RetentionAuditTrail } from './retention-audit-trail';
import { calculateRetentionDates, RetentionLedger } from './retention-calculator';
import {
  DeletionEvaluation,
  DeletionRequest,
  RetentionEvidenceInput,
  RetentionPolicy as RetentionPolicyModel,
} from './types';

export * from './types';
export * from './retention-policy';
export * from './retention-audit-trail';
export * from './retention-calculator';
export * from './legal-hold-manager';
export * from './deletion-gate';
export * from './report-generator';

const ACCOUNT = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const TX_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const AS_OF = '2026-12-21T13:00:00.000Z';

function buildPolicies(): RetentionPolicyRegistry {
  const registry = new RetentionPolicyRegistry(
    DEFAULT_RETENTION_POLICIES.filter((p) => p.policyId !== 'pol-compliance-evaluations-v2'),
  );
  registry.addPolicy({
    policyId: 'pol-asset-metadata-v1',
    policyName: 'Asset metadata one-year retention',
    description: 'Retain asset metadata for one year from policy effective date.',
    evidenceCategory: 'asset_metadata',
    retentionDuration: 1,
    retentionDurationUnit: 'years',
    policyEffectiveDate: '2025-01-01T00:00:00.000Z',
    policyVersion: '1.0.0',
    policyStatus: 'active',
    deletionEligibilityRequirements: { ...DEFAULT_DELETION_REQUIREMENTS },
  });
  registry.addPolicy({
    policyId: 'pol-compliance-eval-v1',
    policyName: 'Compliance evaluation two-year retention (superseded)',
    description: 'Prior two-year retention rule for compliance evaluations.',
    evidenceCategory: 'compliance_evaluation_record',
    retentionDuration: 2,
    retentionDurationUnit: 'years',
    policyEffectiveDate: '2024-01-01T00:00:00.000Z',
    policyVersion: '1.0.0',
    policyStatus: 'active',
    deletionEligibilityRequirements: { ...DEFAULT_DELETION_REQUIREMENTS },
  });
  registry.supersedePolicy(
    'pol-compliance-eval-v1',
    DEFAULT_RETENTION_POLICIES.find((p) => p.policyId === 'pol-compliance-evaluations-v2') as RetentionPolicyModel,
  );
  return registry;
}

export function runDemo(): RetentionReport {
  const registry = buildPolicies();
  const auditTrail = new RetentionAuditTrail();
  const ledger = new RetentionLedger(auditTrail);
  const holdManager = new LegalHoldManager(auditTrail);
  const deletionGate = new DeletionGate(holdManager, auditTrail);

  const evidence: RetentionEvidenceInput[] = [
    {
      evidenceId: 'ev-tx-2018',
      evidenceCategory: 'transaction_record',
      networkIdentifier: 'public',
      accountRefs: [ACCOUNT],
      transactionHash: TX_HASH,
      createdAt: '2018-01-15T09:00:00.000Z',
    },
    {
      evidenceId: 'ev-snapshot-2023',
      evidenceCategory: 'account_balance',
      networkIdentifier: 'public',
      accountRefs: [ACCOUNT],
      createdAt: '2023-01-01T00:00:00.000Z',
    },
    {
      evidenceId: 'ev-compliance-v1',
      evidenceCategory: 'compliance_evaluation_record',
      createdAt: '2025-03-01T00:00:00.000Z',
    },
    {
      evidenceId: 'ev-compliance-v2',
      evidenceCategory: 'compliance_evaluation_record',
      createdAt: '2026-07-01T00:00:00.000Z',
    },
    {
      evidenceId: 'ev-asset-expired',
      evidenceCategory: 'asset_metadata',
      createdAt: '2024-06-01T00:00:00.000Z',
    },
    {
      evidenceId: 'ev-missing-timestamp',
      evidenceCategory: 'account_balance',
      createdAt: null,
      observedAt: 'not-a-date',
    },
  ];

  const uncalculable: string[] = [];
  for (const item of evidence) {
    const policy =
      item.evidenceId === 'ev-compliance-v1'
        ? registry.getPolicy('pol-compliance-eval-v1')
        : registry.getActivePolicy(item.evidenceCategory);
    if (!policy) {
      uncalculable.push(`${item.evidenceId}: no active policy`);
      continue;
    }
    if (item.evidenceId === 'ev-missing-timestamp') {
      const calc = calculateRetentionDates(item, policy);
      uncalculable.push(`${item.evidenceId}: ${calc.explanation}`);
      continue;
    }
    ledger.freezeAssignment(item, policy, AS_OF, 'retention-engine');
  }

  const replacementPolicy = registry.getActivePolicy('compliance_evaluation_record');
  if (replacementPolicy) {
    ledger.freezeAssignment(
      evidence[2],
      replacementPolicy,
      '2026-12-21T13:01:00.000Z',
      'retention-engine',
    );
  }

  holdManager.createHold({
    holdId: 'hold-case-4821',
    reason: 'Active regulatory investigation COMP-4821',
    createdAt: '2026-10-01T09:00:00.000Z',
    createdBy: 'legal-counsel',
    authorization: {
      caseId: 'COMP-4821',
      approver: 'general-counsel',
      approvalReference: 'AUTH-LEGAL-4821',
    },
    evidenceIds: ['ev-snapshot-2023'],
    accountRefs: [ACCOUNT],
    activateImmediately: true,
  });

  holdManager.createHold({
    holdId: 'hold-asset-review',
    reason: 'Temporary asset metadata review',
    createdAt: '2026-12-01T09:00:00.000Z',
    createdBy: 'analyst-1',
    authorization: {
      caseId: 'ASSET-77',
      approver: 'compliance-lead',
      approvalReference: 'AUTH-ASSET-77',
    },
    evidenceIds: ['ev-asset-expired'],
  });
  holdManager.activateHold(
    'hold-asset-review',
    '2026-12-01T10:00:00.000Z',
    'compliance-lead',
    'Activated pending issuer verification',
  );

  const assetEvidence = evidence[4];
  const assetAssignment = ledger.getAssignment(assetEvidence.evidenceId);
  const assetPolicy = registry.getActivePolicy(assetEvidence.evidenceCategory);
  const evaluations: DeletionEvaluation[] = [];

  const blockedByHold: DeletionRequest = {
    requestId: 'del-req-1',
    evidenceId: assetEvidence.evidenceId,
    requestedBy: 'ops-user',
    requesterRole: 'compliance_officer',
    requestedAt: AS_OF,
    reason: 'Cleanup expired asset metadata',
    authorizationReference: 'AUTH-DEL-100',
  };
  evaluations.push(
    deletionGate.evaluateDeletion(blockedByHold, assetEvidence, assetPolicy, assetAssignment, AS_OF),
  );

  const blockedByAccountHold: DeletionRequest = {
    requestId: 'del-req-2',
    evidenceId: 'ev-snapshot-2023',
    requestedBy: 'ops-user',
    requesterRole: 'compliance_officer',
    requestedAt: AS_OF,
    reason: 'Cleanup snapshot',
    authorizationReference: 'AUTH-DEL-101',
  };
  evaluations.push(
    deletionGate.evaluateDeletion(
      blockedByAccountHold,
      evidence[1],
      registry.getActivePolicy('account_balance'),
      ledger.getAssignment('ev-snapshot-2023'),
      AS_OF,
    ),
  );

  holdManager.releaseHold(
    'hold-asset-review',
    '2026-12-21T12:30:00.000Z',
    'compliance-lead',
    'Issuer verification completed; release hold',
  );

  const authorizedRequest: DeletionRequest = {
    requestId: 'del-req-3',
    evidenceId: assetEvidence.evidenceId,
    requestedBy: 'records-officer',
    requesterRole: 'records_manager',
    requestedAt: AS_OF,
    reason: 'Authorized purge after hold release',
    authorizationReference: 'AUTH-DEL-102',
  };
  const approved = deletionGate.evaluateDeletion(
    authorizedRequest,
    assetEvidence,
    assetPolicy,
    assetAssignment,
    AS_OF,
  );
  evaluations.push(approved);
  deletionGate.executeDeletion(approved, 'records-officer', '2026-12-21T13:02:00.000Z');

  const report: RetentionReport = {
    generatedAt: AS_OF,
    policies: registry.listPolicies(),
    assignments: ledger.listAssignments(),
    holds: holdManager.listHolds(),
    activeHoldIds: holdManager
      .listHolds()
      .filter((h) => h.status === 'active')
      .map((h) => h.holdId),
    deletionEvaluations: evaluations,
    auditTrail: auditTrail.list(),
    applicationOnlyDisclaimer: APPLICATION_ONLY_DISCLAIMER,
  };

  console.log(formatRetentionReportAsMarkdown(report));
  console.log(`\nJSON report bytes: ${formatRetentionReportAsJson(report).length}`);
  console.log(`Uncalculable evidence: ${uncalculable.join('; ') || 'none'}`);
  return report;
}

if (require.main === module) {
  runDemo();
}
