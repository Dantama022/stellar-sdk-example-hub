/**
 * Evaluates backup copy count, failure-domain diversity, off-site status,
 * immutability metadata, and source-directory isolation (ISSUE-547).
 */
import * as path from 'path';
import { isPathInsideOrEqual } from './backup-recovery-types';
import {
  BackupInventoryEntry,
  DrReadinessPolicy,
  ReadinessFinding,
  RedundancyAssessment,
  StorageLocationRecord,
} from './dr-readiness-types';

function isRemoteUri(value: string): boolean {
  return /^(s3|gs|az|https?):\/\//i.test(value.trim());
}

export function evaluateRedundancy(
  backups: readonly BackupInventoryEntry[],
  storageLocations: readonly StorageLocationRecord[],
  policy: DrReadinessPolicy,
  sourceDirs: readonly string[] = [],
): RedundancyAssessment {
  const verifiedBackupIds = new Set(
    backups.filter((b) => b.verification.recoverable).map((b) => b.bundle.backupId),
  );

  const relevantLocations = storageLocations.filter((loc) => verifiedBackupIds.has(loc.backupId));
  const accessibleLocations = relevantLocations.filter((loc) => loc.verifiedAccessible);

  const distinctFailureDomains = [
    ...new Set(accessibleLocations.map((loc) => loc.failureDomain)),
  ].sort((a, b) => a.localeCompare(b));

  const offSiteLocations = accessibleLocations.filter((loc) => loc.isOffSite);
  const immutableLocations = accessibleLocations.filter((loc) => loc.immutable);

  const overlappingSourcePaths: string[] = [];
  for (const loc of relevantLocations) {
    if (isRemoteUri(loc.pathOrUri)) {
      continue;
    }
    for (const src of sourceDirs) {
      if (isPathInsideOrEqual(loc.pathOrUri, src)) {
        overlappingSourcePaths.push(`${loc.locationId}:${path.resolve(loc.pathOrUri)}`);
      }
    }
  }
  for (const backup of backups) {
    if (!backup.backupDir) {
      continue;
    }
    for (const src of sourceDirs) {
      if (isPathInsideOrEqual(backup.backupDir, src)) {
        const entry = `${backup.bundle.backupId}:${path.resolve(backup.backupDir)}`;
        if (!overlappingSourcePaths.includes(entry)) {
          overlappingSourcePaths.push(entry);
        }
      }
    }
  }

  const findings: ReadinessFinding[] = [];
  const limitations: string[] = [];
  const redPolicy = policy.redundancy;

  const accessibleCopyCount = accessibleLocations.length;
  const meetsMinCopies = accessibleCopyCount >= redPolicy.minBackupCopies;
  const meetsFailureDomains = distinctFailureDomains.length >= redPolicy.minFailureDomains;
  const meetsOffSiteRequirement = !redPolicy.requireOffSiteCopy || offSiteLocations.length > 0;
  const meetsImmutabilityRequirement =
    !redPolicy.requireImmutableCopy || immutableLocations.length > 0;
  const isolationSafe = !redPolicy.forbidSourceOverlap || overlappingSourcePaths.length === 0;

  if (!isolationSafe) {
    findings.push({
      findingId: 'red-source-overlap',
      code: 'backup_overlaps_source_directory',
      category: 'redundancy',
      severity: 'critical',
      message: `Backup storage overlaps with source data directory: ${overlappingSourcePaths.join(', ')}.`,
    });
  }

  if (!meetsMinCopies) {
    findings.push({
      findingId: 'red-min-copies',
      code: 'insufficient_backup_copies',
      category: 'redundancy',
      severity: 'warning',
      message:
        `Found ${accessibleCopyCount} accessible verified backup copy/copies; ` +
        `policy requires at least ${redPolicy.minBackupCopies}.`,
    });
  }

  if (!meetsFailureDomains) {
    findings.push({
      findingId: 'red-failure-domains',
      code: 'insufficient_failure_domains',
      category: 'redundancy',
      severity: 'warning',
      message:
        `Verified backups span ${distinctFailureDomains.length} failure domain(s); ` +
        `policy requires at least ${redPolicy.minFailureDomains}.`,
    });
  }

  if (!meetsOffSiteRequirement) {
    findings.push({
      findingId: 'red-offsite',
      code: 'missing_offsite_copy',
      category: 'redundancy',
      severity: 'warning',
      message: 'No verified accessible off-site backup copy is registered.',
    });
    limitations.push(
      'Local-only backups do not protect against host, rack, or site-level disasters.',
    );
  }

  if (!meetsImmutabilityRequirement) {
    findings.push({
      findingId: 'red-immutable',
      code: 'missing_immutable_copy',
      category: 'redundancy',
      severity: 'warning',
      message: 'No verified immutable (WORM/write-once) backup copy is registered.',
    });
    limitations.push('Mutable backup copies remain exposed to accidental deletion or tampering.');
  }

  const unverifiedAccessCount = relevantLocations.length - accessibleLocations.length;
  if (unverifiedAccessCount > 0) {
    findings.push({
      findingId: 'red-unverified-access',
      code: 'storage_location_unverified',
      category: 'redundancy',
      severity: 'warning',
      message: `${unverifiedAccessCount} registered backup storage location(s) lack accessibility verification.`,
    });
  }

  if (offSiteLocations.length > 0 && offSiteLocations.every((loc) => !isRemoteUri(loc.pathOrUri))) {
    limitations.push(
      'Off-site locations use local-style paths; confirm physical site separation outside this tool.',
    );
  }

  return {
    totalVerifiedLocations: relevantLocations.length,
    accessibleCopyCount,
    distinctFailureDomains,
    offSiteCopyCount: offSiteLocations.length,
    immutableCopyCount: immutableLocations.length,
    overlappingSourcePaths: overlappingSourcePaths.sort((a, b) => a.localeCompare(b)),
    meetsMinCopies,
    meetsFailureDomains,
    meetsOffSiteRequirement,
    meetsImmutabilityRequirement,
    isolationSafe,
    findings,
    limitations,
  };
}