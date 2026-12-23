/**
 * Evaluates whether a recovery drill remediation actually resolved its target
 * failure mode without premature declaration (ISSUE-549).
 *
 * Kept separate from `examples/compliance/remediation-effectiveness.ts` (ISSUE-528)
 * to preserve existing QA remediation exports with zero breaking changes.
 */
import { parseTimestampMs } from './dr-readiness-types';
import {
  DrillFailureClassification,
  DrillRemediationEffectivenessInput,
  DrillRemediationEffectivenessResult,
  roundMetric,
} from './drill-analysis-types';
import { classifyDrillFailures } from './drill-failure-classifier';
import { DrillExecutionResult, DrillScenarioDefinition } from './drill-types';

function matchesRemediation(
  cls: DrillFailureClassification,
  fingerprints: readonly string[],
  category: DrillRemediationEffectivenessInput['remediation']['failureCategory'],
): boolean {
  if (fingerprints.length > 0) {
    return fingerprints.includes(cls.fingerprint);
  }
  return cls.category === category;
}

function averageRto(drills: readonly DrillExecutionResult[]): number | null {
  const values = drills
    .map((d) => d.measuredTiming?.totalRecoverySeconds)
    .filter((v): v is number => v !== undefined);
  if (values.length === 0) {
    return null;
  }
  return roundMetric(values.reduce((sum, v) => sum + v, 0) / values.length);
}

function countMatchingFailures(
  drills: readonly DrillExecutionResult[],
  fingerprints: readonly string[],
  category: DrillRemediationEffectivenessInput['remediation']['failureCategory'],
  scenarioMap?: ReadonlyMap<string, DrillScenarioDefinition>,
): number {
  let count = 0;
  for (const drill of drills) {
    const classifications = classifyDrillFailures(drill, undefined, scenarioMap);
    count += classifications.filter((c) => matchesRemediation(c, fingerprints, category)).length;
  }
  return count;
}

/**
 * Evaluates remediation effectiveness from before-and-after drill runs.
 * Rejects dry-runs and pre-implementation runs from post-fix evidence, and
 * enforces `minPostDrillRuns` before declaring `effective`.
 */
export function evaluateDrillRemediationEffectiveness(
  input: DrillRemediationEffectivenessInput,
): DrillRemediationEffectivenessResult {
  const { remediation } = input;
  const reasons: string[] = [];

  const preFailureCount = countMatchingFailures(
    input.preDrills,
    remediation.linkedFailureFingerprints,
    remediation.failureCategory,
    input.scenarioMap,
  );
  const preAverageRtoSeconds = averageRto(input.preDrills);

  // Filter post-remediation evidence strictly.
  const referenceIso = remediation.implementedAt ?? remediation.createdAt;
  const refMs = parseTimestampMs(referenceIso);
  const evalMs = parseTimestampMs(input.evaluatedAt);
  const windowEndMs = refMs + input.observationWindowDays * 86400 * 1000;

  const eligiblePostDrills: DrillExecutionResult[] = [];
  let excludedPostDrillCount = 0;

  for (const drill of input.postDrills) {
    const completedMs = parseTimestampMs(drill.completedAt);
    if (drill.mode === 'dry_run') {
      excludedPostDrillCount += 1;
      continue;
    }
    if (completedMs < refMs || completedMs > Math.min(evalMs, windowEndMs)) {
      excludedPostDrillCount += 1;
      continue;
    }
    eligiblePostDrills.push(drill);
  }

  const postFailureCount = countMatchingFailures(
    eligiblePostDrills,
    remediation.linkedFailureFingerprints,
    remediation.failureCategory,
    input.scenarioMap,
  );
  const postAverageRtoSeconds = averageRto(eligiblePostDrills);
  const rtoDeltaSeconds =
    preAverageRtoSeconds !== null && postAverageRtoSeconds !== null
      ? roundMetric(postAverageRtoSeconds - preAverageRtoSeconds)
      : null;

  const recurrenceRate =
    preFailureCount > 0
      ? roundMetric(postFailureCount / preFailureCount)
      : postFailureCount > 0
        ? 1
        : 0;

  if (excludedPostDrillCount > 0) {
    reasons.push(
      `Excluded ${excludedPostDrillCount} post-drill run(s) (dry-run or outside post-implementation window).`,
    );
  }

  if (
    remediation.status === 'open' ||
    remediation.status === 'in_progress' ||
    remediation.status === 'rejected'
  ) {
    reasons.push(
      `Remediation "${remediation.remediationId}" is in status "${remediation.status}" and has not been implemented.`,
    );
    return {
      remediationId: remediation.remediationId,
      verdict: 'not_implemented',
      isEffective: false,
      preFailureCount,
      postFailureCount,
      eligiblePostDrillCount: eligiblePostDrills.length,
      excludedPostDrillCount,
      recurrenceRate,
      preAverageRtoSeconds,
      postAverageRtoSeconds,
      rtoDeltaSeconds,
      reasons,
    };
  }

  if (eligiblePostDrills.length < input.minPostDrillRuns) {
    reasons.push(
      `Insufficient post-remediation drill runs: found ${eligiblePostDrills.length}, required ${input.minPostDrillRuns}.`,
    );
    return {
      remediationId: remediation.remediationId,
      verdict: 'insufficient_evidence',
      isEffective: false,
      preFailureCount,
      postFailureCount,
      eligiblePostDrillCount: eligiblePostDrills.length,
      excludedPostDrillCount,
      recurrenceRate,
      preAverageRtoSeconds,
      postAverageRtoSeconds,
      rtoDeltaSeconds,
      reasons,
    };
  }

  let ineffective = false;

  if (postFailureCount > 0) {
    ineffective = true;
    reasons.push(
      `Target failure mode recurred ${postFailureCount} time(s) across ${eligiblePostDrills.length} post-remediation drill(s).`,
    );
  }

  if (input.requirePassingPostDrill) {
    const hasPassing = eligiblePostDrills.some(
      (d) => d.status === 'passed' || d.status === 'passed_with_warnings',
    );
    if (!hasPassing) {
      ineffective = true;
      reasons.push('No eligible post-remediation drill achieved a passed outcome.');
    }
  }

  if (input.maxRtoSeconds !== undefined) {
    const rtoOverrun = eligiblePostDrills.some(
      (d) =>
        d.measuredTiming !== undefined &&
        d.measuredTiming.totalRecoverySeconds > input.maxRtoSeconds!,
    );
    if (rtoOverrun) {
      ineffective = true;
      reasons.push(
        `One or more post-remediation drills exceeded maximum allowed RTO (${input.maxRtoSeconds}s).`,
      );
    }
  }

  return {
    remediationId: remediation.remediationId,
    verdict: ineffective ? 'ineffective' : 'effective',
    isEffective: !ineffective,
    preFailureCount,
    postFailureCount,
    eligiblePostDrillCount: eligiblePostDrills.length,
    excludedPostDrillCount,
    recurrenceRate,
    preAverageRtoSeconds,
    postAverageRtoSeconds,
    rtoDeltaSeconds,
    reasons,
  };
}