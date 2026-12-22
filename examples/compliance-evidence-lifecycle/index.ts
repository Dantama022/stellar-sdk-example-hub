import { calculateRetentionDeadline, selectPolicyForCategory } from './deadline-calculator';
import { EvidenceLifecycleManager } from './evidence-lifecycle-manager';
import { formatLifecycleReportMarkdown } from './report-generator';
import { LifecycleComplianceReport, RetentionPolicy } from './types';

export function runComplianceEvidenceLifecycleDemo(): LifecycleComplianceReport {
  const policies: RetentionPolicy[] = [
    {
      policyId: 'POL-TX-RETENTION',
      version: '1.0.0',
      category: 'TRANSACTION_ENVELOPE_METADATA',
      retentionDays: 365,
      archiveAfterDays: 90,
      priority: 1,
    },
  ];

  const manager = new EvidenceLifecycleManager(policies);
  const archivableCreatedAt = '2026-01-01T00:00:00.000Z';
  const expiredCreatedAt = '2025-01-01T00:00:00.000Z';
  const now = '2026-12-22T14:58:00.000Z';
  const policy = selectPolicyForCategory('TRANSACTION_ENVELOPE_METADATA', policies);

  manager.register({
    record: {
      evidenceId: 'EVD-LC-001',
      category: 'TRANSACTION_ENVELOPE_METADATA',
      classification: 'confidential',
      createdAt: archivableCreatedAt,
      retentionPolicyId: policy.policyId,
      retentionPolicyVersion: policy.version,
      retentionStartAt: archivableCreatedAt,
      retentionExpiresAt: calculateRetentionDeadline(
        archivableCreatedAt,
        policy.retentionDays
      ),
      state: 'ACTIVE',
      archived: false,
      legalHoldActive: false,
      unresolvedInvestigation: false,
      transitionHistory: [],
    },
    payload: 'transaction workflow evidence: envelope metadata',
  });

  manager.register({
    record: {
      evidenceId: 'EVD-LC-002',
      category: 'TRANSACTION_ENVELOPE_METADATA',
      classification: 'confidential',
      createdAt: expiredCreatedAt,
      retentionPolicyId: policy.policyId,
      retentionPolicyVersion: policy.version,
      retentionStartAt: expiredCreatedAt,
      retentionExpiresAt: calculateRetentionDeadline(expiredCreatedAt, policy.retentionDays),
      state: 'ACTIVE',
      archived: false,
      legalHoldActive: false,
      unresolvedInvestigation: false,
      transitionHistory: [],
    },
    payload: 'transaction workflow evidence: policy evaluation',
  });

  manager.evaluateArchivalEligibility(now);
  manager.monitorRetention(now);
  manager.archiveEvidence(
    'EVD-LC-001',
    'records-admin',
    'admin',
    'mock-cold-store',
    now
  );
  manager.verifyIntegrity('EVD-LC-001', 'compliance-auditor', now);

  manager.placeLegalHold(
    'EVD-LC-002',
    'HOLD-2026-01',
    'Regulatory inquiry',
    'legal-counsel-1',
    'compliance_officer',
    now
  );
  // Attempted disposal under legal hold (must be blocked)
  manager.disposeEvidence('EVD-LC-002', 'lifecycle-cron', 'admin', now);

  const all = manager.listAll();
  return {
    reportId: 'LC-REPORT-2026-12-22-001',
    generatedAt: now,
    totalRecords: all.length,
    activeCount: all.filter((r) => r.state === 'ACTIVE').length,
    underLegalHoldCount: all.filter((r) => r.state === 'UNDER_LEGAL_HOLD').length,
    archivedCount: all.filter((r) => r.state === 'ARCHIVED').length,
    eligibleForDisposalCount: all.filter((r) => r.state === 'ELIGIBLE_FOR_DISPOSAL').length,
    disposedCount: all.filter((r) => r.state === 'DISPOSED').length,
    auditEvents: manager.getAuditEvents(),
  };
}

if (require.main === module) {
  const report = runComplianceEvidenceLifecycleDemo();
  console.log(formatLifecycleReportMarkdown(report));
}
