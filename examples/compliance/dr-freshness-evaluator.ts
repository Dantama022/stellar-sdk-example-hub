/**
 * Evaluates backup freshness per compliance dataset against tier thresholds.
 * Only verified backups satisfy freshness; newer corrupted backups are flagged
 * explicitly rather than resetting the verified backup age clock (ISSUE-547).
 */
import { ComplianceDataset } from './backup-recovery-types';
import {
  BackupFreshnessEvaluation,
  BackupInventoryEntry,
  DatasetFreshnessResult,
  DrReadinessPolicy,
  FreshnessStatus,
  ReadinessFinding,
  ageMinutesBetween,
  isDatasetVerifiedInBackup,
  parseTimestampMs,
  resolveDatasetTier,
} from './dr-readiness-types';

const FRESHNESS_SEVERITY_ORDER: Record<FreshnessStatus, number> = {
  fresh: 0,
  approaching_stale: 1,
  stale: 2,
  unverified: 3,
  missing: 4,
};

export function evaluateBackupFreshness(
  inventory: readonly ComplianceDataset[],
  backups: readonly BackupInventoryEntry[],
  evaluatedAt: string,
  policy: DrReadinessPolicy,
): BackupFreshnessEvaluation {
  const evalMs = parseTimestampMs(evaluatedAt);
  const sortedDatasets = [...inventory].sort((a, b) => a.datasetId.localeCompare(b.datasetId));

  const results: DatasetFreshnessResult[] = [];
  const allFindings: ReadinessFinding[] = [];
  let freshCount = 0;
  let approachingStaleCount = 0;
  let staleCount = 0;
  let unverifiedCount = 0;
  let missingCount = 0;
  let worstStatus: FreshnessStatus = 'fresh';

  for (const ds of sortedDatasets) {
    const tier = resolveDatasetTier(ds, policy);
    const tierPolicy = policy.tiers[tier];
    const findings: ReadinessFinding[] = [];

    const containingRaw = backups
      .filter((entry) => entry.bundle.datasets.some((m) => m.sourceDatasetId === ds.datasetId))
      .sort((a, b) => parseTimestampMs(b.bundle.createdAt) - parseTimestampMs(a.bundle.createdAt));

    const containingVerified = containingRaw.filter((entry) =>
      isDatasetVerifiedInBackup(entry, ds.datasetId),
    );

    const latestRaw = containingRaw[0];
    const latestVerified = containingVerified[0];

    const newerUnverifiedBackupPresent = Boolean(
      latestRaw &&
        (!latestVerified ||
          parseTimestampMs(latestRaw.bundle.createdAt) >
            parseTimestampMs(latestVerified.bundle.createdAt)),
    );

    let status: FreshnessStatus;
    let ageMinutes: number | null = null;

    if (!latestRaw) {
      status = 'missing';
      findings.push({
        findingId: `fresh-missing-${ds.datasetId}`,
        code: 'backup_missing',
        category: 'freshness',
        severity: tier === 'critical' || tier === 'high' ? 'critical' : 'warning',
        datasetId: ds.datasetId,
        message: `No backup exists for ${tier}-tier dataset "${ds.datasetId}".`,
      });
    } else if (!latestVerified) {
      status = 'unverified';
      findings.push({
        findingId: `fresh-unverified-${ds.datasetId}`,
        code: 'backup_unverified_only',
        category: 'freshness',
        severity: tier === 'critical' || tier === 'high' ? 'critical' : 'error',
        datasetId: ds.datasetId,
        backupId: latestRaw.bundle.backupId,
        message:
          `Dataset "${ds.datasetId}" only appears in unverified or failed backup(s) ` +
          `(latest: "${latestRaw.bundle.backupId}").`,
      });
    } else {
      const backupMs = parseTimestampMs(latestVerified.bundle.createdAt);
      ageMinutes = ageMinutesBetween(latestVerified.bundle.createdAt, evaluatedAt);

      if (backupMs > evalMs) {
        status = 'unverified';
        findings.push({
          findingId: `fresh-future-${ds.datasetId}`,
          code: 'backup_timestamp_in_future',
          category: 'freshness',
          severity: 'warning',
          datasetId: ds.datasetId,
          backupId: latestVerified.bundle.backupId,
          message:
            `Verified backup "${latestVerified.bundle.backupId}" for "${ds.datasetId}" ` +
            `is timestamped in the future relative to evaluation time "${evaluatedAt}".`,
        });
      } else if (ageMinutes > tierPolicy.maxBackupAgeMinutes) {
        status = 'stale';
        findings.push({
          findingId: `fresh-stale-${ds.datasetId}`,
          code: 'backup_stale',
          category: 'freshness',
          severity: tier === 'critical' ? 'critical' : 'warning',
          datasetId: ds.datasetId,
          backupId: latestVerified.bundle.backupId,
          message:
            `Latest verified backup "${latestVerified.bundle.backupId}" for "${ds.datasetId}" ` +
            `is ${ageMinutes} min old, exceeding max age ${tierPolicy.maxBackupAgeMinutes} min.`,
        });
      } else if (ageMinutes >= tierPolicy.maxBackupAgeMinutes * tierPolicy.warningThresholdRatio) {
        status = 'approaching_stale';
        findings.push({
          findingId: `fresh-warn-${ds.datasetId}`,
          code: 'backup_approaching_stale',
          category: 'freshness',
          severity: 'warning',
          datasetId: ds.datasetId,
          backupId: latestVerified.bundle.backupId,
          message:
            `Latest verified backup "${latestVerified.bundle.backupId}" for "${ds.datasetId}" ` +
            `is ${ageMinutes} min old, approaching max age ${tierPolicy.maxBackupAgeMinutes} min.`,
        });
      } else {
        status = 'fresh';
      }

      if (newerUnverifiedBackupPresent && latestRaw) {
        findings.push({
          findingId: `fresh-newer-bad-${ds.datasetId}`,
          code: 'newer_unverified_backup',
          category: 'freshness',
          severity: 'warning',
          datasetId: ds.datasetId,
          backupId: latestRaw.bundle.backupId,
          message:
            `Newer backup "${latestRaw.bundle.backupId}" (${latestRaw.bundle.createdAt}) failed ` +
            `verification; freshness uses older verified backup "${latestVerified.bundle.backupId}".`,
        });
      }
    }

    if (status === 'fresh') freshCount += 1;
    else if (status === 'approaching_stale') approachingStaleCount += 1;
    else if (status === 'stale') staleCount += 1;
    else if (status === 'unverified') unverifiedCount += 1;
    else missingCount += 1;

    if (FRESHNESS_SEVERITY_ORDER[status] > FRESHNESS_SEVERITY_ORDER[worstStatus]) {
      worstStatus = status;
    }

    results.push({
      datasetId: ds.datasetId,
      datasetType: ds.datasetType,
      tier,
      status,
      maxAllowedAgeMinutes: tierPolicy.maxBackupAgeMinutes,
      latestVerifiedBackupId: latestVerified?.bundle.backupId ?? null,
      latestVerifiedBackupAt: latestVerified?.bundle.createdAt ?? null,
      latestVerifiedAgeMinutes: ageMinutes,
      latestRawBackupId: latestRaw?.bundle.backupId ?? null,
      latestRawBackupAt: latestRaw?.bundle.createdAt ?? null,
      newerUnverifiedBackupPresent,
      findings,
    });
    allFindings.push(...findings);
  }

  return {
    evaluatedAt,
    overallStatus: sortedDatasets.length === 0 ? 'missing' : worstStatus,
    freshCount,
    approachingStaleCount,
    staleCount,
    unverifiedCount,
    missingCount,
    datasets: results,
    findings: allFindings,
  };
}