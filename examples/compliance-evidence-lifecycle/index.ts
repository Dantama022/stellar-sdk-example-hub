import { calculateRetentionDeadline, selectPolicyForCategory } from './deadline-calculator';
import { EvidenceLifecycleEngine } from './lifecycle-engine';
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

  const engine = new EvidenceLifecycleEngine();
  const createdAt = '2025-01-01T00:00:00.000Z';
  const now = '2026-12-22T14:58:00.000Z';
  const policy = selectPolicyForCategory('TRANSACTION_ENVELOPE_METADATA', policies);

  engine.register({
    evidenceId: 'EVD-LC-001',
    category: 'TRANSACTION_ENVELOPE_METADATA',
    createdAt,
    retentionPolicyId: policy.policyId,
    retentionPolicyVersion: policy.version,
    retentionStartAt: createdAt,
    retentionExpiresAt: calculateRetentionDeadline(createdAt, policy.retentionDays),
    state: 'ACTIVE',
    archived: false,
    legalHoldActive: false,
    unresolvedInvestigation: false,
    transitionHistory: [],
  });

  engine.register({
    evidenceId: 'EVD-LC-002',
    category: 'TRANSACTION_ENVELOPE_METADATA',
    createdAt,
    retentionPolicyId: policy.policyId,
    retentionPolicyVersion: policy.version,
    retentionStartAt: createdAt,
    retentionExpiresAt: calculateRetentionDeadline(createdAt, policy.retentionDays),
    state: 'ACTIVE',
    archived: false,
    legalHoldActive: false,
    unresolvedInvestigation: false,
    transitionHistory: [],
  });

  engine.transitionState('EVD-LC-001', 'ELIGIBLE_FOR_ARCHIVAL', 'lifecycle-cron', '90d elapsed', now);
  engine.transitionState('EVD-LC-001', 'ARCHIVED', 'lifecycle-cron', 'Archived to cold mock store', now);

  engine.placeLegalHold('EVD-LC-002', 'HOLD-2026-01', 'Regulatory inquiry', 'legal-counsel-1', now);
  // Attempted disposal under legal hold (must be blocked)
  engine.transitionState('EVD-LC-002', 'DISPOSED', 'lifecycle-cron', 'Attempted disposal', now);

  const all = engine.listAll();
  return {
    reportId: 'LC-REPORT-2026-12-22-001',
    generatedAt: now,
    totalRecords: all.length,
    activeCount: all.filter((r) => r.state === 'ACTIVE').length,
    underLegalHoldCount: all.filter((r) => r.state === 'UNDER_LEGAL_HOLD').length,
    archivedCount: all.filter((r) => r.state === 'ARCHIVED').length,
    eligibleForDisposalCount: all.filter((r) => r.state === 'ELIGIBLE_FOR_DISPOSAL').length,
    disposedCount: all.filter((r) => r.state === 'DISPOSED').length,
    auditEvents: engine.getAuditEvents(),
  };
}

if (require.main === module) {
  const report = runComplianceEvidenceLifecycleDemo();
  console.log(formatLifecycleReportMarkdown(report));
}
