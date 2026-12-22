/**
 * Classifies recovery drill issues into structured failure categories, severities,
 * deterministic fingerprints, root-cause hints, and recommended actions (ISSUE-549).
 */
import {
  DrillFailureCategory,
  DrillFailureClassification,
  DrillFailureSeverity,
  buildFailureFingerprint,
} from './drill-analysis-types';
import { getDrillScenarioById } from './drill-scenario-library';
import {
  DrillExecutionResult,
  DrillIssue,
  DrillPhase,
  DrillScenarioDefinition,
} from './drill-types';

interface IssueMapping {
  category: DrillFailureCategory;
  severity: DrillFailureSeverity;
  rootCauseHint: string;
  recommendedAction: string;
}

function resolveIssueMapping(issue: DrillIssue): IssueMapping {
  switch (issue.code) {
    case 'digest_mismatch':
    case 'malformed_backup_file':
    case 'dataset_id_mismatch':
    case 'unsupported_algorithm':
      return {
        category: 'integrity_corruption',
        severity: 'critical',
        rootCauseHint: 'Backup artifact was altered, truncated, or written with an invalid digest.',
        recommendedAction:
          'Quarantine the affected bundle, verify storage durability, and create a fresh verified backup.',
      };
    case 'missing_backup_file':
    case 'missing_bundle_manifest':
    case 'incomplete_manifest':
    case 'missing_dependency':
    case 'missing_backup_component':
    case 'missing_target':
    case 'restore_halted_missing_dependency':
      return {
        category: 'missing_dependency',
        severity: 'critical',
        rootCauseHint: 'Backup bundle omitted one or more required datasets or manifest entries.',
        recommendedAction:
          'Re-run dependency-aware backup planning to capture the full transitive closure.',
      };
    case 'incompatible_version':
    case 'schema_version_mismatch':
    case 'dataset_version_mismatch':
    case 'dependency_version_mismatch':
      return {
        category: 'version_incompatibility',
        severity: 'high',
        rootCauseHint: 'Dataset or schema versions inside the backup disagree with declared requirements.',
        recommendedAction:
          'Align backup dataset versions or execute a verified schema migration before retrying.',
      };
    case 'injected_restore_failure':
    case 'restore_failed':
    case 'missing_restored_file':
      return {
        category: 'restoration_failure',
        severity: 'critical',
        rootCauseHint: 'Restoration step halted before all planned datasets were written and verified.',
        recommendedAction:
          'Inspect restoration logs, resolve filesystem/worker failure, and re-run from clean sandbox.',
      };
    case 'structural_integrity_failure':
    case 'missing_evidence_reference':
    case 'missing_decision_reference':
    case 'missing_provenance_dependency':
    case 'missing_policy_reference':
    case 'lifecycle_reconstruction_failure':
      return {
        category: 'validation_failure',
        severity: 'critical',
        rootCauseHint: 'Restored datasets failed structural, referential, provenance, or lifecycle checks.',
        recommendedAction:
          'Verify cross-dataset referential consistency in source data and rebuild backup snapshots.',
      };
    case 'lifecycle_warning':
      return {
        category: 'validation_failure',
        severity: 'low',
        rootCauseHint: 'Lifecycle event timestamps disagree with sequence order (sequence order used).',
        recommendedAction:
          'Audit clock synchronization on systems recording lifecycle event timestamps.',
      };
    case 'rto_breached':
      return {
        category: 'rto_breach',
        severity: 'high',
        rootCauseHint: 'Measured recovery and validation duration exceeded the scenario or tier RTO target.',
        recommendedAction:
          'Profile restoration bottlenecks, reduce bundle overhead, or adjust recovery procedures.',
      };
    case 'safety_guard_blocked':
      return {
        category: 'safety_violation',
        severity: 'critical',
        rootCauseHint: 'Drill request violated isolation, authorization, forbidden-path, or overwrite policy.',
        recommendedAction:
          'Provide explicit authorization and target an empty, isolated sandbox directory.',
      };
    case 'readiness_not_ready':
      return {
        category: 'readiness_gap',
        severity: 'high',
        rootCauseHint: 'Post-drill DR readiness evaluation still reported critical blockers.',
        recommendedAction:
          'Review DR readiness report blockers (freshness, coverage, redundancy) and remediate.',
      };
    case 'readiness_degraded':
    case 'readiness_unverified':
      return {
        category: 'readiness_gap',
        severity: 'medium',
        rootCauseHint: 'Post-drill DR readiness passed core gates but retains warnings or unverified items.',
        recommendedAction:
          'Address remaining readiness warnings (redundancy, approaching staleness, or missing ticket).',
      };
    case 'interrupted_after_dataset':
    case 'cleanup_skipped_unsafe_path':
      return {
        category: 'operational_interruption',
        severity: 'medium',
        rootCauseHint: 'Drill execution paused mid-run or skipped an unsafe cleanup action.',
        recommendedAction:
          'Resume drill from its verified checkpoint or clean up scratch files manually.',
      };
    default:
      if (issue.code.startsWith('safety_warning_')) {
        return {
          category: 'safety_violation',
          severity: 'low',
          rootCauseHint: 'Non-blocking safety control warning recorded during preflight checks.',
          recommendedAction: 'Supply missing approval metadata (e.g., authorization ticket reference).',
        };
      }
      return {
        category: 'unknown_failure',
        severity: issue.severity === 'warning' ? 'medium' : 'high',
        rootCauseHint: `Unmapped drill issue code "${issue.code}" raised during phase "${issue.phase}".`,
        recommendedAction: 'Inspect the drill issue payload and classify the root cause manually.',
      };
  }
}

export function classifyDrillIssue(
  issue: DrillIssue,
  drill: DrillExecutionResult,
  expectedFailureCodes: readonly string[] = [],
  index = 0,
): DrillFailureClassification {
  const mapping = resolveIssueMapping(issue);
  const fingerprint = buildFailureFingerprint(
    mapping.category,
    issue.code,
    issue.phase,
    issue.datasetId,
  );
  const expectedByScenario = expectedFailureCodes.includes(issue.code);

  return {
    classificationId: `cls-${drill.drillId}-${index + 1}`,
    drillId: drill.drillId,
    scenarioId: drill.scenarioId,
    phase: issue.phase,
    issueCode: issue.code,
    category: mapping.category,
    severity: mapping.severity,
    fingerprint,
    datasetId: issue.datasetId,
    expectedByScenario,
    rootCauseHint: mapping.rootCauseHint,
    recommendedAction: mapping.recommendedAction,
    message: issue.message,
  };
}

/**
 * Classifies every issue raised by a drill execution result. Synthesizes an
 * `operational_interruption` classification when a drill ends paused or aborted
 * with no explicit issue records.
 */
export function classifyDrillFailures(
  drill: DrillExecutionResult,
  expectedFailureCodes?: readonly string[],
  scenarioMap?: ReadonlyMap<string, DrillScenarioDefinition>,
): DrillFailureClassification[] {
  const resolvedExpected =
    expectedFailureCodes ??
    scenarioMap?.get(drill.scenarioId)?.expectedFailureCodes ??
    getDrillScenarioById(drill.scenarioId)?.expectedFailureCodes ??
    [];

  const classifications = drill.issues.map((issue, idx) =>
    classifyDrillIssue(issue, drill, resolvedExpected, idx),
  );

  if (
    (drill.status === 'aborted' || drill.status === 'paused_checkpoint') &&
    classifications.length === 0
  ) {
    const activePhase: DrillPhase =
      drill.steps.find((s) => s.status === 'pending')?.phase ??
      drill.steps[drill.steps.length - 1]?.phase ??
      'controlled_restoration';
    const issueCode = drill.status === 'aborted' ? 'drill_aborted' : 'drill_paused_checkpoint';
    const expectedByScenario = drill.expectedOutcome === drill.status;

    classifications.push({
      classificationId: `cls-${drill.drillId}-op-1`,
      drillId: drill.drillId,
      scenarioId: drill.scenarioId,
      phase: activePhase,
      issueCode,
      category: 'operational_interruption',
      severity: expectedByScenario ? 'low' : 'medium',
      fingerprint: buildFailureFingerprint('operational_interruption', issueCode, activePhase),
      expectedByScenario,
      rootCauseHint:
        drill.status === 'aborted'
          ? 'Drill was explicitly aborted before completing all phases.'
          : 'Drill paused at a verified checkpoint awaiting resumption.',
      recommendedAction: 'Resume the drill from its verified checkpoint to complete validation.',
      message:
        drill.status === 'aborted'
          ? `Drill "${drill.drillId}" aborted before completing phase "${activePhase}".`
          : `Drill "${drill.drillId}" paused at checkpoint pending phase "${activePhase}".`,
    });
  }

  return classifications;
}