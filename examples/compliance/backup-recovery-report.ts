/**
 * Deterministic JSON and readable terminal report generators for ISSUE-546.
 */
import {
  BACKUP_RECOVERY_DISCLAIMER,
  BackupBundleManifest,
  BackupBundleVerificationResult,
  BackupRecoveryReport,
  RecoveryPlan,
  RecoveryValidationResult,
  RestorationExecutionRecord,
} from './backup-recovery-types';

export interface BuildBackupRecoveryReportInput {
  reportId: string;
  generatedAt: string;
  bundle: BackupBundleManifest;
  verification: BackupBundleVerificationResult;
  recoveryPlan: RecoveryPlan;
  restorationExecution?: RestorationExecutionRecord;
  validationResult?: RecoveryValidationResult;
}

export function buildBackupRecoveryReport(
  input: BuildBackupRecoveryReportInput,
): BackupRecoveryReport {
  const sourceDatasetRefs = input.bundle.datasets
    .map((d) => `${d.sourceDatasetId}@v${d.sourceDatasetVersion}`)
    .sort((a, b) => a.localeCompare(b));

  const restoredDatasetRefs = [
    ...(input.restorationExecution?.restoredDatasetIds ?? []),
  ].sort((a, b) => a.localeCompare(b));

  const unresolvedLimitations = [
    'Local filesystem backup verification does not guarantee off-site disaster recovery.',
    'Application-level compliance backup does not control Stellar ledger availability.',
    ...input.verification.limitations.filter(
      (lim) => !lim.startsWith('Verification confirms local filesystem integrity'),
    ),
  ];

  if (!input.verification.recoverable) {
    unresolvedLimitations.push(
      `Backup "${input.bundle.backupId}" is not verified as recoverable (${input.verification.overallStatus}).`,
    );
  }
  if (input.recoveryPlan.missingComponents.length > 0) {
    unresolvedLimitations.push(
      `Missing backup components: ${input.recoveryPlan.missingComponents.join(', ')}.`,
    );
  }

  return {
    reportId: input.reportId,
    generatedAt: input.generatedAt,
    backupId: input.bundle.backupId,
    sourceDatasetRefs,
    backupCreationStatus: input.bundle.backupStatus,
    integrityVerification: input.verification,
    recoveryPlan: input.recoveryPlan,
    restorationExecution: input.restorationExecution,
    restoredDatasetRefs,
    dependencyResolution: {
      resolvedCount: input.recoveryPlan.steps.length,
      missingDependencies: [...input.recoveryPlan.missingComponents],
      versionIssues: input.recoveryPlan.incompatibleVersions.map((i) => i.message),
    },
    validationFindings: [...(input.validationResult?.findings ?? [])],
    recoveryReadinessStatus: input.recoveryPlan.readinessStatus,
    unresolvedLimitations,
    disclaimer: BACKUP_RECOVERY_DISCLAIMER,
  };
}

export function formatBackupRecoveryReportJson(report: BackupRecoveryReport): string {
  return JSON.stringify(report, null, 2);
}

export function formatBackupRecoveryReportText(report: BackupRecoveryReport): string {
  const lines: string[] = [
    `Backup & Recovery Report: ${report.reportId}`,
    `Generated At: ${report.generatedAt}`,
    `Backup ID: ${report.backupId}`,
    `Backup Status: ${report.backupCreationStatus}`,
    `Integrity Status: ${report.integrityVerification.overallStatus} (recoverable: ${report.integrityVerification.recoverable})`,
    `Recovery Readiness: ${report.recoveryReadinessStatus}`,
    `Source Datasets (${report.sourceDatasetRefs.length}): ${report.sourceDatasetRefs.join(', ') || 'none'}`,
    `Restored Datasets (${report.restoredDatasetRefs.length}): ${report.restoredDatasetRefs.join(', ') || 'none'}`,
  ];

  if (report.dependencyResolution.missingDependencies.length > 0) {
    lines.push(
      `Missing Dependencies: ${report.dependencyResolution.missingDependencies.join(', ')}`,
    );
  }
  if (report.dependencyResolution.versionIssues.length > 0) {
    lines.push('Version Issues:');
    for (const issue of report.dependencyResolution.versionIssues) {
      lines.push(`  - ${issue}`);
    }
  }
  if (report.validationFindings.length > 0) {
    lines.push(`Validation Findings (${report.validationFindings.length}):`);
    for (const f of report.validationFindings) {
      lines.push(`  - [${f.severity}] ${f.code} (${f.datasetId}): ${f.message}`);
    }
  }
  if (report.unresolvedLimitations.length > 0) {
    lines.push('Unresolved Limitations:');
    for (const lim of report.unresolvedLimitations) {
      lines.push(`  - ${lim}`);
    }
  }
  lines.push(`Note: ${report.disclaimer}`);
  return lines.join('\n');
}