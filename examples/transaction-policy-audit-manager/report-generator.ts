import { verifyPolicyIntegrity } from './integrity-verifier';
import { diffPolicyVersions } from './policy-diff';
import { PolicyStoreAdapter } from './policy-store';
import { AuditReport, ReproductionResult } from './types';

export const AUDIT_DISCLAIMER =
  'A SHA-256 content hash detects accidental or unauthorized edits to stored JSON, but does not by itself prove who authored or approved a policy. Local JSON audit files can be modified by users with sufficient filesystem access.';

export function generateAuditReport(
  store: PolicyStoreAdapter,
  reproductions: ReproductionResult[] = [],
  generatedAt: string = new Date().toISOString(),
): AuditReport {
  const state = store.load();
  const versionHistory = Object.values(state.versions).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const integrityChecks = versionHistory.map(verifyPolicyIntegrity);
  const changeSummaries = [];
  for (let i = 1; i < versionHistory.length; i += 1) {
    changeSummaries.push(diffPolicyVersions(versionHistory[i - 1], versionHistory[i]));
  }

  const inconsistencies: string[] = [];
  for (const check of integrityChecks) {
    if (!check.valid) {
      inconsistencies.push(`Integrity failure for version "${check.versionId}": ${check.note}`);
    }
  }
  for (const evalRecord of state.evaluations) {
    const version = state.versions[evalRecord.policyVersionId];
    if (!version) {
      inconsistencies.push(
        `Evaluation "${evalRecord.recordId}" references missing policy version "${evalRecord.policyVersionId}".`,
      );
    } else if (version.contentHash !== evalRecord.policyContentHash) {
      inconsistencies.push(
        `Evaluation "${evalRecord.recordId}" hash does not match stored version "${evalRecord.policyVersionId}".`,
      );
    }
  }

  return {
    generatedAt,
    activeVersionId: state.activeVersionId,
    versionHistory,
    integrityChecks,
    changeSummaries,
    evaluations: state.evaluations,
    rollbacks: state.rollbacks,
    reproductions,
    inconsistencies,
    disclaimer: AUDIT_DISCLAIMER,
  };
}

export function formatAuditReportAsJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatAuditReportAsConsole(report: AuditReport): string {
  const lines: string[] = [
    '=== Transaction Policy Audit Report ===',
    `Generated:      ${report.generatedAt}`,
    `Active Version: ${report.activeVersionId ?? 'none'}`,
    `Versions:       ${report.versionHistory.length}`,
    `Evaluations:    ${report.evaluations.length}`,
    `Rollbacks:      ${report.rollbacks.length}`,
    '',
    'Integrity Checks:',
  ];

  for (const check of report.integrityChecks) {
    lines.push(
      `  - [${check.valid ? 'OK' : 'TAMPERED'}] ${check.versionId} (${check.actualHash.slice(0, 12)}...)`,
    );
  }

  if (report.changeSummaries.length > 0) {
    lines.push('', 'Change Summaries:');
    for (const diff of report.changeSummaries) {
      lines.push(`  ${diff.fromVersionId} -> ${diff.toVersionId}:`);
      for (const item of diff.summary) {
        lines.push(`    * ${item}`);
      }
    }
  }

  if (report.inconsistencies.length > 0) {
    lines.push('', 'Inconsistencies:');
    for (const issue of report.inconsistencies) {
      lines.push(`  ! ${issue}`);
    }
  }

  lines.push('', `Disclaimer: ${report.disclaimer}`);
  return lines.join('\n');
}
