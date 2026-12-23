/**
 * Backup manifest completeness, file presence, SHA-256 digest, schema version,
 * and dependency integrity verifier (ISSUE-546).
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  BackupBundleManifest,
  BackupBundleVerificationResult,
  BackupManifest,
  BackupVerificationIssue,
  BackupVerificationResult,
  ComplianceDataset,
  computeDatasetDigest,
} from './backup-recovery-types';

/**
 * Verifies every manifest and backed-up dataset file in a backup directory.
 * A backup is marked `recoverable: true` only when all checks succeed with zero errors.
 */
export function verifyBackupBundle(
  backupDir: string,
  verifiedAt: string,
): BackupBundleVerificationResult {
  const resolvedDir = path.resolve(backupDir);
  const manifestPath = path.join(resolvedDir, 'backup-manifest.json');
  const issues: BackupVerificationIssue[] = [];
  const limitations = [
    'Verification confirms local filesystem integrity only; off-site durability is not checked.',
  ];

  if (!fs.existsSync(manifestPath)) {
    issues.push({
      code: 'missing_bundle_manifest',
      severity: 'error',
      message: `Missing bundle manifest at "${manifestPath}".`,
    });
    return {
      backupId: path.basename(resolvedDir),
      verifiedAt,
      overallStatus: 'incomplete',
      recoverable: false,
      datasetResults: [],
      issues,
      limitations,
    };
  }

  let bundle: BackupBundleManifest;
  try {
    bundle = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupBundleManifest;
  } catch (err) {
    issues.push({
      code: 'malformed_backup_file',
      severity: 'error',
      message: `Bundle manifest could not be parsed: ${(err as Error).message}`,
    });
    return {
      backupId: path.basename(resolvedDir),
      verifiedAt,
      overallStatus: 'failed',
      recoverable: false,
      datasetResults: [],
      issues,
      limitations,
    };
  }

  if (!bundle.backupId || !bundle.createdAt || !Array.isArray(bundle.datasets)) {
    issues.push({
      code: 'incomplete_manifest',
      severity: 'error',
      message: 'Bundle manifest is missing required metadata fields (backupId, createdAt, datasets).',
    });
  }

  if (bundle.backupStatus === 'incomplete' || (bundle.missingDatasetIds?.length ?? 0) > 0) {
    issues.push({
      code: 'incomplete_manifest',
      severity: 'error',
      message:
        `Backup "${bundle.backupId}" is marked incomplete. ` +
        `Missing datasets: ${(bundle.missingDatasetIds ?? []).join(', ') || 'unspecified'}.`,
    });
  }

  const manifestMap = new Map<string, BackupManifest>();
  for (const m of bundle.datasets ?? []) {
    manifestMap.set(m.sourceDatasetId, m);
  }

  const datasetResults: BackupVerificationResult[] = [];
  for (const manifest of [...(bundle.datasets ?? [])].sort((a, b) =>
    a.sourceDatasetId.localeCompare(b.sourceDatasetId),
  )) {
    const result = verifySingleDataset(resolvedDir, manifest, manifestMap, verifiedAt);
    datasetResults.push(result);
    issues.push(...result.issues);
  }

  const hasIncomplete = issues.some((i) => i.code === 'incomplete_manifest');
  const hasError = issues.some((i) => i.severity === 'error');
  const overallStatus: BackupBundleVerificationResult['overallStatus'] = !hasError
    ? 'verified'
    : hasIncomplete && !issues.some((i) => i.code === 'digest_mismatch')
      ? 'incomplete'
      : 'failed';

  return {
    backupId: bundle.backupId ?? path.basename(resolvedDir),
    verifiedAt,
    overallStatus,
    recoverable: !hasError && datasetResults.length > 0,
    datasetResults,
    issues,
    limitations,
  };
}

function verifySingleDataset(
  backupDir: string,
  manifest: BackupManifest,
  allManifests: ReadonlyMap<string, BackupManifest>,
  verifiedAt: string,
): BackupVerificationResult {
  const issues: BackupVerificationIssue[] = [];
  const datasetId = manifest.sourceDatasetId;

  if (
    !manifest.backupId ||
    !manifest.sourceDatasetId ||
    !manifest.sourceDatasetVersion ||
    !manifest.schemaVersion ||
    !manifest.contentDigest ||
    !manifest.fileName
  ) {
    issues.push({
      code: 'incomplete_manifest',
      severity: 'error',
      datasetId,
      message: `Manifest for "${datasetId || 'unknown'}" is missing required fields.`,
    });
    return {
      backupId: manifest.backupId,
      datasetId,
      verifiedAt,
      valid: false,
      expectedDigest: manifest.contentDigest ?? '',
      actualDigest: null,
      issues,
    };
  }

  if (manifest.digestAlgorithm !== 'SHA-256') {
    issues.push({
      code: 'unsupported_algorithm',
      severity: 'error',
      datasetId,
      message: `Unsupported digest algorithm "${manifest.digestAlgorithm}" for "${datasetId}".`,
    });
    return {
      backupId: manifest.backupId,
      datasetId,
      verifiedAt,
      valid: false,
      expectedDigest: manifest.contentDigest,
      actualDigest: null,
      issues,
    };
  }

  const filePath = path.join(backupDir, 'datasets', manifest.fileName);
  if (!fs.existsSync(filePath)) {
    issues.push({
      code: 'missing_backup_file',
      severity: 'error',
      datasetId,
      message: `Backup file missing for "${datasetId}" at "${filePath}".`,
    });
    return {
      backupId: manifest.backupId,
      datasetId,
      verifiedAt,
      valid: false,
      expectedDigest: manifest.contentDigest,
      actualDigest: null,
      issues,
    };
  }

  let parsed: ComplianceDataset;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ComplianceDataset;
  } catch (err) {
    issues.push({
      code: 'malformed_backup_file',
      severity: 'error',
      datasetId,
      message: `Backup file for "${datasetId}" is corrupted JSON: ${(err as Error).message}`,
    });
    return {
      backupId: manifest.backupId,
      datasetId,
      verifiedAt,
      valid: false,
      expectedDigest: manifest.contentDigest,
      actualDigest: null,
      issues,
    };
  }

  if (parsed.datasetId !== manifest.sourceDatasetId) {
    issues.push({
      code: 'dataset_id_mismatch',
      severity: 'error',
      datasetId,
      message: `Expected datasetId "${manifest.sourceDatasetId}", found "${parsed.datasetId}".`,
    });
  }

  if (parsed.schemaVersion !== manifest.schemaVersion) {
    issues.push({
      code: 'schema_version_mismatch',
      severity: 'error',
      datasetId,
      message: `Expected schemaVersion "${manifest.schemaVersion}", found "${parsed.schemaVersion}".`,
    });
  }

  if (parsed.datasetVersion !== manifest.sourceDatasetVersion) {
    issues.push({
      code: 'dataset_version_mismatch',
      severity: 'error',
      datasetId,
      message:
        `Expected datasetVersion "${manifest.sourceDatasetVersion}", ` +
        `found "${parsed.datasetVersion}".`,
    });
  }

  const actualDigest = computeDatasetDigest(parsed, manifest.digestAlgorithm);
  if (actualDigest !== manifest.contentDigest) {
    issues.push({
      code: 'digest_mismatch',
      severity: 'error',
      datasetId,
      message:
        `Digest mismatch for "${datasetId}": expected ${manifest.contentDigest}, ` +
        `computed ${actualDigest}.`,
    });
  }

  for (const dep of manifest.relatedDatasetDependencies) {
    const depManifest = allManifests.get(dep.datasetId);
    if (!depManifest) {
      issues.push({
        code: 'missing_dependency',
        severity: dep.required ? 'error' : 'warning',
        datasetId,
        relatedDatasetId: dep.datasetId,
        message: `Backed-up dataset "${datasetId}" references missing dependency "${dep.datasetId}".`,
      });
    } else if (depManifest.sourceDatasetVersion !== dep.requiredVersion) {
      issues.push({
        code: 'dependency_version_mismatch',
        severity: dep.required ? 'error' : 'warning',
        datasetId,
        relatedDatasetId: dep.datasetId,
        message:
          `Dataset "${datasetId}" expects "${dep.datasetId}" v${dep.requiredVersion}, ` +
          `but backup holds v${depManifest.sourceDatasetVersion}.`,
      });
    }
  }

  const valid = !issues.some((i) => i.severity === 'error');
  return {
    backupId: manifest.backupId,
    datasetId,
    verifiedAt,
    valid,
    expectedDigest: manifest.contentDigest,
    actualDigest,
    issues,
  };
}