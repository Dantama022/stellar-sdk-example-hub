/**
 * Orchestrates backup integrity, coverage, freshness, RPO/RTO, and redundancy
 * assessments into a deterministic DR readiness decision and scorecard (ISSUE-547).
 */
import { evaluateBackupFreshness } from './dr-freshness-evaluator';
import { analyzeBackupCoverage } from './dr-coverage-analyzer';
import { evaluateRedundancy } from './dr-redundancy-checker';
import { evaluateRpoRto } from './dr-rpo-rto-evaluator';
import {
  DR_READINESS_DISCLAIMER,
  DisasterRecoveryReadinessReport,
  DrEvaluationInput,
  DrReadinessPolicy,
  ReadinessComparison,
  ReadinessFinding,
  ReadinessRecommendation,
  ReadinessScoreBreakdown,
  ReadinessStatus,
  RecommendationPriority,
} from './dr-readiness-types';

const PRIORITY_ORDER: Record<RecommendationPriority, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function buildDefaultDrPolicy(): DrReadinessPolicy {
  return {
    policyId: 'compliance-dr-default',
    policyVersion: '1.0.0',
    strictWallClockRpo: true,
    tiers: {
      critical: {
        tier: 'critical',
        maxBackupAgeMinutes: 60,
        maxRpoMinutes: 60,
        maxRtoSeconds: 300,
        warningThresholdRatio: 0.75,
        maxRtoMeasurementAgeDays: 30,
        requireMeasuredRto: true,
        requireVerifiedIntegrity: true,
      },
      high: {
        tier: 'high',
        maxBackupAgeMinutes: 240,
        maxRpoMinutes: 240,
        maxRtoSeconds: 900,
        warningThresholdRatio: 0.75,
        maxRtoMeasurementAgeDays: 60,
        requireMeasuredRto: true,
        requireVerifiedIntegrity: true,
      },
      standard: {
        tier: 'standard',
        maxBackupAgeMinutes: 1440,
        maxRpoMinutes: 1440,
        maxRtoSeconds: 3600,
        warningThresholdRatio: 0.8,
        maxRtoMeasurementAgeDays: 90,
        requireMeasuredRto: false,
        requireVerifiedIntegrity: true,
      },
      archival: {
        tier: 'archival',
        maxBackupAgeMinutes: 10080,
        maxRpoMinutes: 10080,
        maxRtoSeconds: 14400,
        warningThresholdRatio: 0.8,
        maxRtoMeasurementAgeDays: 180,
        requireMeasuredRto: false,
        requireVerifiedIntegrity: true,
      },
    },
    datasetTypeTiers: {
      compliance_decisions: 'critical',
      lifecycle_events: 'critical',
      evidence_references: 'critical',
      policy_versions: 'high',
      schema_definitions: 'high',
      migration_manifests: 'standard',
      transformation_provenance: 'standard',
      configuration_metadata: 'standard',
    },
    redundancy: {
      minBackupCopies: 2,
      minFailureDomains: 2,
      requireOffSiteCopy: true,
      requireImmutableCopy: false,
      forbidSourceOverlap: true,
    },
  };
}

export function evaluateDisasterRecoveryReadiness(
  input: DrEvaluationInput,
): DisasterRecoveryReadinessReport {
  const verifiedBackupCount = input.backups.filter((b) => b.verification.recoverable).length;
  const failedBackupCount = input.backups.length - verifiedBackupCount;

  const integrityFindings: ReadinessFinding[] = [];
  if (input.backups.length === 0) {
    integrityFindings.push({
      findingId: 'int-no-backups',
      code: 'no_backups_registered',
      category: 'integrity',
      severity: 'critical',
      message: 'No backup bundles are registered for readiness evaluation.',
    });
  } else if (verifiedBackupCount === 0) {
    integrityFindings.push({
      findingId: 'int-none-verified',
      code: 'no_verified_backups',
      category: 'integrity',
      severity: 'critical',
      message: `All ${input.backups.length} registered backup(s) failed integrity verification.`,
    });
  } else if (failedBackupCount > 0) {
    integrityFindings.push({
      findingId: 'int-some-failed',
      code: 'partial_backup_verification_failures',
      category: 'integrity',
      severity: 'warning',
      message: `${failedBackupCount} of ${input.backups.length} backup bundle(s) failed verification.`,
    });
  }

  const freshness = evaluateBackupFreshness(
    input.inventory,
    input.backups,
    input.evaluatedAt,
    input.policy,
  );
  const coverage = analyzeBackupCoverage(input.inventory, input.backups, input.policy);
  const rpoRto = evaluateRpoRto(
    input.inventory,
    input.backups,
    input.recoveryTimings,
    input.evaluatedAt,
    input.policy,
  );
  const redundancy = evaluateRedundancy(
    input.backups,
    input.storageLocations,
    input.policy,
    input.sourceDirs ?? [],
  );

  const findings: ReadinessFinding[] = [
    ...integrityFindings,
    ...coverage.findings,
    ...freshness.findings,
    ...rpoRto.findings,
    ...redundancy.findings,
  ];

  const blockers = findings.filter((f) => f.severity === 'critical' || f.severity === 'error');
  const criticalRtoUnverified = rpoRto.rtoResults.some(
    (r) =>
      (r.tier === 'critical' || r.tier === 'high') &&
      input.policy.tiers[r.tier].requireMeasuredRto &&
      r.status === 'unverified',
  );
  const hasCriticalBlocker = findings.some((f) => f.severity === 'critical');
  const hasWarning = findings.some((f) => f.severity === 'warning' || f.severity === 'error');

  let overallStatus: ReadinessStatus;
  if (hasCriticalBlocker || input.inventory.length === 0) {
    overallStatus = 'not_ready';
  } else if (criticalRtoUnverified) {
    overallStatus = 'unverified';
  } else if (hasWarning) {
    overallStatus = 'degraded';
  } else {
    overallStatus = 'ready';
  }

  const score = computeScore(input.backups.length, verifiedBackupCount, coverage, freshness, rpoRto, redundancy);
  const recommendations = buildRecommendations(findings);

  const limitations = [
    'Readiness scoring is an internal decision aid and cannot override critical gating blockers.',
    'Verified local restoration proves format/integrity recovery, not external network availability.',
    ...redundancy.limitations,
  ];

  return {
    reportId: input.reportId,
    evaluatedAt: input.evaluatedAt,
    policyId: input.policy.policyId,
    policyVersion: input.policy.policyVersion,
    overallStatus,
    score,
    backupCount: input.backups.length,
    verifiedBackupCount,
    failedBackupCount,
    freshness,
    coverage,
    rpoRto,
    redundancy,
    findings,
    blockers,
    recommendations,
    limitations,
    disclaimer: DR_READINESS_DISCLAIMER,
  };
}

function computeScore(
  totalBackups: number,
  verifiedBackups: number,
  coverage: DisasterRecoveryReadinessReport['coverage'],
  freshness: DisasterRecoveryReadinessReport['freshness'],
  rpoRto: DisasterRecoveryReadinessReport['rpoRto'],
  redundancy: DisasterRecoveryReadinessReport['redundancy'],
): ReadinessScoreBreakdown {
  const integrityMax = 25;
  const coverageMax = 25;
  const freshnessMax = 20;
  const rpoRtoMax = 20;
  const redundancyMax = 10;

  const integrityScore =
    totalBackups === 0 ? 0 : Math.round((verifiedBackups / totalBackups) * integrityMax);

  const depRatio =
    coverage.totalDatasets === 0
      ? 0
      : coverage.dependencyCompleteDatasets / coverage.totalDatasets;
  const coverageScore = Math.round(depRatio * coverageMax);

  const totalFresh = freshness.datasets.length;
  const freshPoints =
    freshness.freshCount * 1 +
    freshness.approachingStaleCount * 0.7 +
    freshness.staleCount * 0.25;
  const freshnessScore = totalFresh === 0 ? 0 : Math.round((freshPoints / totalFresh) * freshnessMax);

  const rpoTotal = rpoRto.rpoResults.length;
  const rtoTotal = rpoRto.rtoResults.length;
  const scoreObj = (status: string): number => {
    if (status === 'compliant') return 1;
    if (status === 'warning') return 0.7;
    if (status === 'unverified') return 0.3;
    return 0;
  };
  const rpoPoints =
    rpoTotal === 0
      ? 0
      : rpoRto.rpoResults.reduce((acc, r) => acc + scoreObj(r.status), 0) / rpoTotal;
  const rtoPoints =
    rtoTotal === 0
      ? 0
      : rpoRto.rtoResults.reduce((acc, r) => acc + scoreObj(r.status), 0) / rtoTotal;
  const rpoRtoScore = Math.round(((rpoPoints + rtoPoints) / 2) * rpoRtoMax);

  let redundancyScore = 0;
  if (redundancy.isolationSafe) redundancyScore += 3;
  if (redundancy.meetsMinCopies) redundancyScore += 3;
  if (redundancy.meetsFailureDomains) redundancyScore += 2;
  if (redundancy.meetsOffSiteRequirement) redundancyScore += 2;

  const totalScore =
    integrityScore + coverageScore + freshnessScore + rpoRtoScore + redundancyScore;

  return {
    totalScore,
    maxScore: integrityMax + coverageMax + freshnessMax + rpoRtoMax + redundancyMax,
    integrityScore,
    integrityMax,
    coverageScore,
    coverageMax,
    freshnessScore,
    freshnessMax,
    rpoRtoScore,
    rpoRtoMax,
    redundancyScore,
    redundancyMax,
  };
}

function buildRecommendations(findings: readonly ReadinessFinding[]): ReadinessRecommendation[] {
  const recommendations: ReadinessRecommendation[] = [];
  const seen = new Set<string>();

  for (const f of findings) {
    const key = `${f.code}:${f.datasetId ?? f.backupId ?? 'global'}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    if (f.severity === 'info') {
      continue;
    }

    const priority: RecommendationPriority =
      f.severity === 'critical' ? 'critical' : f.severity === 'error' ? 'high' : 'medium';

    recommendations.push({
      priority,
      category: f.category,
      targetRef: f.datasetId ?? f.backupId,
      action: actionForCode(f.code, f.datasetId, f.backupId),
      rationale: f.message,
    });
  }

  return recommendations.sort(
    (a, b) =>
      PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
      a.category.localeCompare(b.category) ||
      (a.targetRef ?? '').localeCompare(b.targetRef ?? ''),
  );
}

function actionForCode(code: string, datasetId?: string, backupId?: string): string {
  const target = datasetId ?? backupId ?? 'affected datasets';
  switch (code) {
    case 'backup_missing':
    case 'dataset_not_covered':
    case 'rpo_no_backup':
      return `Create and verify a complete backup covering "${target}".`;
    case 'backup_unverified_only':
    case 'dataset_unverified_backup_only':
    case 'no_verified_backups':
      return `Investigate verification failure and produce a newly verified backup for "${target}".`;
    case 'missing_dependency_in_bundle':
    case 'dependency_version_mismatch':
      return `Re-run dependency-aware backup planning to produce a consistent bundle for "${target}".`;
    case 'backup_stale':
    case 'rpo_breached':
      return `Execute an immediate backup cycle for "${target}" and shorten scheduled backup intervals.`;
    case 'backup_approaching_stale':
    case 'rpo_approaching_limit':
      return `Schedule a backup soon for "${target}" to restore RPO/freshness headroom.`;
    case 'newer_unverified_backup':
      return `Quarantine and diagnose failed backup "${backupId ?? target}" before retiring older verified copies.`;
    case 'rto_unmeasured':
    case 'rto_simulated_only':
      return `Run a controlled restoration drill and record measured recovery duration for "${target}".`;
    case 'rto_measurement_stale':
      return `Repeat a restoration drill to refresh recovery timing evidence for "${target}".`;
    case 'rto_breached':
    case 'rto_restoration_failed':
      return `Remediate restoration bottlenecks or failures preventing "${target}" from meeting RTO.`;
    case 'backup_overlaps_source_directory':
      return 'Relocate backups to an isolated directory/storage target separate from source data.';
    case 'missing_offsite_copy':
      return 'Replicate verified backup bundles to an independent off-site location.';
    case 'insufficient_failure_domains':
      return 'Distribute verified backup copies across independent failure domains.';
    case 'insufficient_backup_copies':
      return 'Increase verified backup copy retention to meet policy minimums.';
    default:
      return `Review and remediate finding "${code}" for "${target}".`;
  }
}

export function compareReadinessSnapshots(
  previous: DisasterRecoveryReadinessReport,
  current: DisasterRecoveryReadinessReport,
): ReadinessComparison {
  const prevCodes = new Set(previous.blockers.map((b) => `${b.code}:${b.datasetId ?? 'global'}`));
  const currCodes = new Set(current.blockers.map((b) => `${b.code}:${b.datasetId ?? 'global'}`));

  const newBlockerCodes = [...currCodes]
    .filter((c) => !prevCodes.has(c))
    .sort((a, b) => a.localeCompare(b));
  const resolvedBlockerCodes = [...prevCodes]
    .filter((c) => !currCodes.has(c))
    .sort((a, b) => a.localeCompare(b));

  const scoreDelta = current.score.totalScore - previous.score.totalScore;
  const trend: ReadinessComparison['trend'] =
    scoreDelta > 0 || (resolvedBlockerCodes.length > 0 && newBlockerCodes.length === 0)
      ? 'improved'
      : scoreDelta < 0 || newBlockerCodes.length > 0
        ? 'regressed'
        : 'unchanged';

  return {
    previousReportId: previous.reportId,
    currentReportId: current.reportId,
    previousStatus: previous.overallStatus,
    currentStatus: current.overallStatus,
    scoreDelta,
    newBlockerCodes,
    resolvedBlockerCodes,
    trend,
  };
}