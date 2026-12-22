import { FINDINGS_NOTICE, FindingsRegistry, verifyAuditTrail } from './qa-findings';
import { analyzeRecurrence, overdueFindings } from './finding-remediation';
import { computePriority } from './finding-prioritization';

/** Full lifecycle export. Contains references and descriptions only, never evidence contents. */
export function generateFindingsReport(reg: FindingsRegistry, now: string) {
  const all = reg.list();
  const overdue = new Set(overdueFindings(reg, now).map((f) => f.findingId));
  const byStatus: Record<string, number> = {};
  for (const f of all) byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
  return {
    generatedAt: now,
    notice: FINDINGS_NOTICE,
    summary: { total: all.length, byStatus, overdue: [...overdue].sort() },
    findings: all.map((f) => ({
      findingId: f.findingId,
      references: {
        samplingRunId: f.samplingRunId,
        qaReviewId: f.qaReviewId,
        evidenceId: f.evidenceId,
        transactionHash: f.transactionHash,
        networkId: f.networkId,
        workflowId: f.workflowId,
        policy: `${f.policyId}:${f.policyVersion}`,
      },
      category: f.category,
      severity: f.severity,
      priority: computePriority(f, all, now, reg.config),
      impactDescription: f.impactDescription,
      ownerId: f.ownerId,
      status: f.status,
      overdue: overdue.has(f.findingId),
      escalated: f.escalated,
      detectedAt: f.detectedAt,
      targetDate: f.targetDate,
      resolvedAt: f.resolvedAt,
      classificationHistory: f.classificationHistory,
      remediationActions: f.remediationActions,
      dependencies: f.dependencies,
      verifications: f.verifications,
      audit: f.audit,
      auditCheck: verifyAuditTrail(f),
    })),
    recurrence: analyzeRecurrence(all, reg.config.recurrenceThreshold),
  };
}
