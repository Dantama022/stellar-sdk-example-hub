/**
 * Evaluates Recovery Point Objective (RPO) and Recovery Time Objective (RTO)
 * compliance per dataset. Simulated estimates never satisfy RTO compliance as
 * verified evidence; failed restorations never count as passing proof (ISSUE-547).
 */
import { ComplianceDataset } from './backup-recovery-types';
import {
  BackupInventoryEntry,
  DrReadinessPolicy,
  EvidenceSourceKind,
  MeasuredRecoveryTiming,
  ObjectiveStatus,
  ReadinessFinding,
  RpoEvaluationResult,
  RpoRtoAssessment,
  RtoEvaluationResult,
  ageMinutesBetween,
  isDatasetVerifiedInBackup,
  parseTimestampMs,
  resolveDatasetTier,
} from './dr-readiness-types';

const OBJECTIVE_ORDER: Record<ObjectiveStatus, number> = {
  compliant: 0,
  warning: 1,
  unverified: 2,
  breached: 3,
};

function worseStatus(a: ObjectiveStatus, b: ObjectiveStatus): ObjectiveStatus {
  return OBJECTIVE_ORDER[b] > OBJECTIVE_ORDER[a] ? b : a;
}

export function evaluateRpoRto(
  inventory: readonly ComplianceDataset[],
  backups: readonly BackupInventoryEntry[],
  recoveryTimings: readonly MeasuredRecoveryTiming[],
  evaluatedAt: string,
  policy: DrReadinessPolicy,
): RpoRtoAssessment {
  const sortedDatasets = [...inventory].sort((a, b) => a.datasetId.localeCompare(b.datasetId));
  const rpoResults: RpoEvaluationResult[] = [];
  const rtoResults: RtoEvaluationResult[] = [];
  const allFindings: ReadinessFinding[] = [];
  let rpoOverall: ObjectiveStatus = sortedDatasets.length === 0 ? 'unverified' : 'compliant';
  let rtoOverall: ObjectiveStatus = sortedDatasets.length === 0 ? 'unverified' : 'compliant';

  for (const ds of sortedDatasets) {
    const rpo = evaluateDatasetRpo(ds, backups, evaluatedAt, policy);
    const rto = evaluateDatasetRto(ds, recoveryTimings, evaluatedAt, policy);
    rpoResults.push(rpo);
    rtoResults.push(rto);
    allFindings.push(...rpo.findings, ...rto.findings);
    rpoOverall = worseStatus(rpoOverall, rpo.status);
    rtoOverall = worseStatus(rtoOverall, rto.status);
  }

  return {
    evaluatedAt,
    rpoStatus: rpoOverall,
    rtoStatus: rtoOverall,
    rpoResults,
    rtoResults,
    findings: allFindings,
  };
}

function evaluateDatasetRpo(
  ds: ComplianceDataset,
  backups: readonly BackupInventoryEntry[],
  evaluatedAt: string,
  policy: DrReadinessPolicy,
): RpoEvaluationResult {
  const tier = resolveDatasetTier(ds, policy);
  const tierPolicy = policy.tiers[tier];
  const findings: ReadinessFinding[] = [];

  const verifiedBackups = backups
    .filter((entry) => isDatasetVerifiedInBackup(entry, ds.datasetId))
    .sort((a, b) => parseTimestampMs(b.bundle.createdAt) - parseTimestampMs(a.bundle.createdAt));

  const latestVerified = verifiedBackups[0];
  if (!latestVerified) {
    const hasUnverified = backups.some((entry) =>
      entry.bundle.datasets.some((m) => m.sourceDatasetId === ds.datasetId),
    );
    const evidenceSource: EvidenceSourceKind = hasUnverified ? 'unverified_backup' : 'missing';
    findings.push({
      findingId: `rpo-unverified-${ds.datasetId}`,
      code: hasUnverified ? 'rpo_only_unverified_backup' : 'rpo_no_backup',
      category: 'rpo_rto',
      severity: tier === 'critical' ? 'critical' : 'error',
      datasetId: ds.datasetId,
      message: `RPO cannot be verified for "${ds.datasetId}" (${tier}) because no verified backup exists.`,
    });
    return {
      datasetId: ds.datasetId,
      datasetType: ds.datasetType,
      tier,
      status: 'unverified',
      maxRpoMinutes: tierPolicy.maxRpoMinutes,
      latestVerifiedBackupId: null,
      latestVerifiedBackupAt: null,
      datasetUpdatedAt: ds.updatedAt,
      backupAgeMinutes: null,
      unbackedDataLagMinutes: null,
      hasUnbackedChanges: true,
      marginMinutes: null,
      evidenceSource,
      findings,
    };
  }

  const backupAgeMinutes = Math.max(
    0,
    ageMinutesBetween(latestVerified.bundle.createdAt, evaluatedAt),
  );
  const rawLag = ageMinutesBetween(latestVerified.bundle.createdAt, ds.updatedAt);
  const hasUnbackedChanges = rawLag > 0;
  const unbackedDataLagMinutes = Math.max(0, rawLag);

  const effectiveExposure = policy.strictWallClockRpo ? backupAgeMinutes : unbackedDataLagMinutes;
  const marginMinutes = Math.round((tierPolicy.maxRpoMinutes - effectiveExposure) * 100) / 100;

  let status: ObjectiveStatus;
  if (effectiveExposure > tierPolicy.maxRpoMinutes) {
    status = 'breached';
    findings.push({
      findingId: `rpo-breach-${ds.datasetId}`,
      code: 'rpo_breached',
      category: 'rpo_rto',
      severity: tier === 'critical' ? 'critical' : 'error',
      datasetId: ds.datasetId,
      backupId: latestVerified.bundle.backupId,
      message:
        `RPO breached for "${ds.datasetId}" (${tier}): exposure ${effectiveExposure} min ` +
        `exceeds target ${tierPolicy.maxRpoMinutes} min.`,
    });
  } else if (effectiveExposure >= tierPolicy.maxRpoMinutes * tierPolicy.warningThresholdRatio) {
    status = 'warning';
    findings.push({
      findingId: `rpo-warn-${ds.datasetId}`,
      code: 'rpo_approaching_limit',
      category: 'rpo_rto',
      severity: 'warning',
      datasetId: ds.datasetId,
      backupId: latestVerified.bundle.backupId,
      message:
        `RPO approaching limit for "${ds.datasetId}" (${tier}): ${effectiveExposure} min ` +
        `of ${tierPolicy.maxRpoMinutes} min target.`,
    });
  } else {
    status = 'compliant';
  }

  if (hasUnbackedChanges && status === 'compliant') {
    findings.push({
      findingId: `rpo-delta-${ds.datasetId}`,
      code: 'unbacked_dataset_changes',
      category: 'rpo_rto',
      severity: 'info',
      datasetId: ds.datasetId,
      backupId: latestVerified.bundle.backupId,
      message:
        `Dataset "${ds.datasetId}" was updated ${unbackedDataLagMinutes} min after latest ` +
        `verified backup "${latestVerified.bundle.backupId}" (still within RPO target).`,
    });
  }

  return {
    datasetId: ds.datasetId,
    datasetType: ds.datasetType,
    tier,
    status,
    maxRpoMinutes: tierPolicy.maxRpoMinutes,
    latestVerifiedBackupId: latestVerified.bundle.backupId,
    latestVerifiedBackupAt: latestVerified.bundle.createdAt,
    datasetUpdatedAt: ds.updatedAt,
    backupAgeMinutes,
    unbackedDataLagMinutes,
    hasUnbackedChanges,
    marginMinutes,
    evidenceSource: 'verified_backup',
    findings,
  };
}

function evaluateDatasetRto(
  ds: ComplianceDataset,
  recoveryTimings: readonly MeasuredRecoveryTiming[],
  evaluatedAt: string,
  policy: DrReadinessPolicy,
): RtoEvaluationResult {
  const tier = resolveDatasetTier(ds, policy);
  const tierPolicy = policy.tiers[tier];
  const findings: ReadinessFinding[] = [];

  const matching = recoveryTimings
    .filter((t) => t.datasetIds.includes(ds.datasetId))
    .sort((a, b) => parseTimestampMs(b.completedAt) - parseTimestampMs(a.completedAt));

  const verifiedTimings = matching.filter((t) => t.evidenceSource === 'verified_restoration');
  const latestVerified = verifiedTimings[0];
  const latestAny = matching[0];

  if (!latestVerified) {
    const simulatedOnly = latestAny?.evidenceSource === 'simulated_estimate';
    findings.push({
      findingId: `rto-missing-${ds.datasetId}`,
      code: simulatedOnly ? 'rto_simulated_only' : 'rto_unmeasured',
      category: 'rpo_rto',
      severity: tierPolicy.requireMeasuredRto ? 'warning' : 'info',
      datasetId: ds.datasetId,
      message: simulatedOnly
        ? `Dataset "${ds.datasetId}" only has simulated RTO estimate "${latestAny.timingId}"; verified restoration timing is required.`
        : `No verified restoration timing exists for "${ds.datasetId}".`,
    });
    return {
      datasetId: ds.datasetId,
      datasetType: ds.datasetType,
      tier,
      status: 'unverified',
      maxRtoSeconds: tierPolicy.maxRtoSeconds,
      latestTimingId: latestAny?.timingId ?? null,
      measuredAt: latestAny?.completedAt ?? null,
      measurementAgeDays: latestAny
        ? Math.round((ageMinutesBetween(latestAny.completedAt, evaluatedAt) / 1440) * 100) / 100
        : null,
      totalRecoverySeconds: latestAny?.totalRecoverySeconds ?? null,
      marginSeconds: null,
      evidenceSource: simulatedOnly ? 'simulated_estimate' : 'missing',
      isStaleMeasurement: false,
      findings,
    };
  }

  const ageDays =
    Math.round((Math.max(0, ageMinutesBetween(latestVerified.completedAt, evaluatedAt)) / 1440) * 100) /
    100;
  const isStaleMeasurement = ageDays > tierPolicy.maxRtoMeasurementAgeDays;
  const marginSeconds =
    Math.round((tierPolicy.maxRtoSeconds - latestVerified.totalRecoverySeconds) * 100) / 100;

  let status: ObjectiveStatus;

  if (!latestVerified.succeeded || latestVerified.validationPassed === false) {
    status = 'breached';
    findings.push({
      findingId: `rto-failed-${ds.datasetId}`,
      code: 'rto_restoration_failed',
      category: 'rpo_rto',
      severity: tier === 'critical' ? 'critical' : 'error',
      datasetId: ds.datasetId,
      backupId: latestVerified.backupId,
      message: `Latest restoration timing "${latestVerified.timingId}" for "${ds.datasetId}" failed execution or validation.`,
    });
  } else if (latestVerified.totalRecoverySeconds > tierPolicy.maxRtoSeconds) {
    status = 'breached';
    findings.push({
      findingId: `rto-breach-${ds.datasetId}`,
      code: 'rto_breached',
      category: 'rpo_rto',
      severity: tier === 'critical' ? 'critical' : 'error',
      datasetId: ds.datasetId,
      backupId: latestVerified.backupId,
      message:
        `RTO breached for "${ds.datasetId}" (${tier}): measured ${latestVerified.totalRecoverySeconds}s ` +
        `exceeds target ${tierPolicy.maxRtoSeconds}s.`,
    });
  } else if (isStaleMeasurement) {
    status = 'warning';
    findings.push({
      findingId: `rto-stale-${ds.datasetId}`,
      code: 'rto_measurement_stale',
      category: 'rpo_rto',
      severity: 'warning',
      datasetId: ds.datasetId,
      backupId: latestVerified.backupId,
      message:
        `RTO measurement "${latestVerified.timingId}" for "${ds.datasetId}" is ${ageDays} days old, ` +
        `exceeding max age ${tierPolicy.maxRtoMeasurementAgeDays} days.`,
    });
  } else if (
    latestVerified.totalRecoverySeconds >=
    tierPolicy.maxRtoSeconds * tierPolicy.warningThresholdRatio
  ) {
    status = 'warning';
    findings.push({
      findingId: `rto-warn-${ds.datasetId}`,
      code: 'rto_approaching_limit',
      category: 'rpo_rto',
      severity: 'warning',
      datasetId: ds.datasetId,
      backupId: latestVerified.backupId,
      message:
        `RTO approaching limit for "${ds.datasetId}" (${tier}): ${latestVerified.totalRecoverySeconds}s ` +
        `of ${tierPolicy.maxRtoSeconds}s target.`,
    });
  } else {
    status = 'compliant';
  }

  return {
    datasetId: ds.datasetId,
    datasetType: ds.datasetType,
    tier,
    status,
    maxRtoSeconds: tierPolicy.maxRtoSeconds,
    latestTimingId: latestVerified.timingId,
    measuredAt: latestVerified.completedAt,
    measurementAgeDays: ageDays,
    totalRecoverySeconds: latestVerified.totalRecoverySeconds,
    marginSeconds,
    evidenceSource: 'verified_restoration',
    isStaleMeasurement,
    findings,
  };
}