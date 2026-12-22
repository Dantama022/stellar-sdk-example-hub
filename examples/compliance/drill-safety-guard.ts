/**
 * Safety controls for recovery drills: enforces directory isolation,
 * forbidden-path protection, authorization gating, sandbox verification,
 * overwrite checks, and safe cleanup targets (ISSUE-548).
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isPathInsideOrEqual } from './backup-recovery-types';
import {
  DrillMode,
  DrillSafetyCheckItem,
  DrillSafetyEvaluation,
  DrillSafetyPolicy,
} from './drill-types';

export interface SafetyCheckInput {
  evaluatedAt: string;
  mode: DrillMode;
  backupDir: string;
  sourceDir?: string;
  destinationDir: string;
  checkpointDir: string;
  authorizedBy?: string;
  authorizationTicket?: string;
  policy: DrillSafetyPolicy;
  isResuming?: boolean;
}

export const SANDBOX_MARKER_FILE = '.drill-sandbox';

function isFilesystemRoot(target: string): boolean {
  const resolved = path.resolve(target);
  return path.parse(resolved).root === resolved;
}

function directoriesOverlap(dirA: string, dirB: string): boolean {
  return isPathInsideOrEqual(dirA, dirB) || isPathInsideOrEqual(dirB, dirA);
}

/**
 * Evaluates all preflight safety controls before a recovery drill runs or resumes.
 * Any failed `error`-severity check blocks execution.
 */
export function evaluateDrillSafety(input: SafetyCheckInput): DrillSafetyEvaluation {
  const checks: DrillSafetyCheckItem[] = [];
  const resolvedDest = path.resolve(input.destinationDir);
  const resolvedBackup = path.resolve(input.backupDir);
  const resolvedCheckpoint = path.resolve(input.checkpointDir);
  const resolvedSource = input.sourceDir ? path.resolve(input.sourceDir) : undefined;

  // 1. Source isolation check.
  if (resolvedSource) {
    const destOverlapsSource = directoriesOverlap(resolvedDest, resolvedSource);
    const ckptOverlapsSource = directoriesOverlap(resolvedCheckpoint, resolvedSource);
    const passed = !destOverlapsSource && !ckptOverlapsSource;
    checks.push({
      checkId: 'safety-source-isolation',
      code: 'source_isolation',
      passed,
      severity: 'error',
      message: passed
        ? 'Destination and checkpoint directories are isolated from source data.'
        : `Drill path overlaps with source directory "${resolvedSource}".`,
    });
  } else {
    checks.push({
      checkId: 'safety-source-isolation',
      code: 'source_isolation',
      passed: true,
      severity: 'info',
      message: 'No source directory supplied; backup isolation and forbidden paths still enforced.',
    });
  }

  // 2. Backup isolation check.
  const destOverlapsBackup = directoriesOverlap(resolvedDest, resolvedBackup);
  const ckptOverlapsBackup = directoriesOverlap(resolvedCheckpoint, resolvedBackup);
  checks.push({
    checkId: 'safety-backup-isolation',
    code: 'backup_isolation',
    passed: !destOverlapsBackup && !ckptOverlapsBackup,
    severity: 'error',
    message:
      !destOverlapsBackup && !ckptOverlapsBackup
        ? 'Destination and checkpoint directories are isolated from backup bundle.'
        : `Drill path overlaps with backup directory "${resolvedBackup}".`,
  });

  // 3. Forbidden paths and filesystem root guard.
  const hitsRoot =
    isFilesystemRoot(resolvedDest) ||
    isFilesystemRoot(resolvedCheckpoint) ||
    isFilesystemRoot(resolvedBackup);
  const matchingForbidden = input.policy.forbiddenPaths.filter((fp) => {
    const resolvedForbidden = path.resolve(fp);
    return (
      directoriesOverlap(resolvedDest, resolvedForbidden) ||
      directoriesOverlap(resolvedCheckpoint, resolvedForbidden)
    );
  });
  const forbiddenPassed = !hitsRoot && matchingForbidden.length === 0;
  checks.push({
    checkId: 'safety-forbidden-path',
    code: 'forbidden_path',
    passed: forbiddenPassed,
    severity: 'error',
    message: forbiddenPassed
      ? 'Drill directories do not intersect filesystem roots or forbidden paths.'
      : hitsRoot
        ? 'Refusing to operate against a filesystem root directory.'
        : `Drill directory overlaps forbidden path(s): ${matchingForbidden.join(', ')}.`,
  });

  // 4. Explicit authorization gating.
  const hasAuthorizer = Boolean(input.authorizedBy?.trim());
  const requiresAuth = input.policy.requireExplicitAuthorization && input.mode !== 'dry_run';
  if (requiresAuth && !hasAuthorizer) {
    checks.push({
      checkId: 'safety-authorization',
      code: 'authorization',
      passed: false,
      severity: 'error',
      message: 'Explicit `authorizedBy` identity is required to execute this recovery drill.',
    });
  } else if (requiresAuth && !input.authorizationTicket?.trim()) {
    checks.push({
      checkId: 'safety-authorization',
      code: 'authorization',
      passed: true,
      severity: 'warning',
      message: `Drill authorized by "${input.authorizedBy}" without an approval ticket reference.`,
    });
  } else {
    checks.push({
      checkId: 'safety-authorization',
      code: 'authorization',
      passed: true,
      severity: 'info',
      message: hasAuthorizer
        ? `Drill authorized by "${input.authorizedBy}".`
        : 'Dry-run drill permitted without explicit operator authorization.',
    });
  }

  // 5. Isolated sandbox verification.
  const insideOsTmp = isPathInsideOrEqual(resolvedDest, os.tmpdir());
  const hasMarker = fs.existsSync(path.join(resolvedDest, SANDBOX_MARKER_FILE));
  const sandboxOk = !input.policy.requireIsolatedSandbox || insideOsTmp || hasMarker;
  checks.push({
    checkId: 'safety-sandbox-marker',
    code: 'sandbox_marker',
    passed: sandboxOk,
    severity: 'error',
    message: sandboxOk
      ? insideOsTmp
        ? 'Destination resides inside the OS temporary sandbox area.'
        : hasMarker
          ? `Destination contains "${SANDBOX_MARKER_FILE}" marker.`
          : 'Sandbox requirement disabled by policy.'
      : `Destination "${resolvedDest}" must reside under OS temp directory or contain "${SANDBOX_MARKER_FILE}".`,
  });

  // 6. Destination overwrite safety.
  const destExists = fs.existsSync(resolvedDest);
  const existingEntries = destExists
    ? fs.readdirSync(resolvedDest).filter((entry) => entry !== SANDBOX_MARKER_FILE)
    : [];
  const hasExistingData = existingEntries.length > 0;
  const overwriteBlocked =
    input.mode === 'full_execution' &&
    !input.isResuming &&
    hasExistingData &&
    !input.policy.allowOverwriteDestination;

  checks.push({
    checkId: 'safety-overwrite-policy',
    code: 'overwrite_policy',
    passed: !overwriteBlocked,
    severity: 'error',
    message: overwriteBlocked
      ? `Destination "${resolvedDest}" is non-empty (${existingEntries.length} item(s)) and overwrite is disabled.`
      : input.isResuming && hasExistingData
        ? 'Existing destination files allowed while resuming from verified checkpoint.'
        : 'Destination overwrite policy satisfied.',
  });

  const blockingReasons = checks
    .filter((c) => !c.passed && c.severity === 'error')
    .map((c) => c.message);

  return {
    evaluatedAt: input.evaluatedAt,
    safeToProceed: blockingReasons.length === 0,
    checks,
    blockingReasons,
  };
}

/**
 * Verifies that a directory is safe to recursively delete during drill cleanup.
 */
export function isSafeCleanupTarget(
  targetDir: string,
  protectedDirs: readonly string[],
): boolean {
  const resolvedTarget = path.resolve(targetDir);
  if (isFilesystemRoot(resolvedTarget)) {
    return false;
  }
  for (const dir of protectedDirs) {
    if (!dir) {
      continue;
    }
    if (directoriesOverlap(resolvedTarget, path.resolve(dir))) {
      return false;
    }
  }
  return true;
}