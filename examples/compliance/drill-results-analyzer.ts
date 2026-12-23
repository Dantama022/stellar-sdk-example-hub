/**
 * Aggregates recovery drill outcomes, failure categories, RTO statistics,
 * and unexpected actionable findings across single runs or suites (ISSUE-549).
 */
import {
  DRILL_SEVERITY_RANK,
  DrillFailureCategory,
  DrillFailureClassification,
  DrillOutcomeSummary,
  DrillSuiteAnalysis,
  roundMetric,
} from './drill-analysis-types';
import { classifyDrillFailures } from './drill-failure-classifier';
import { getDrillScenarioById } from './drill-scenario-library';
import {
  DrillExecutionResult,
  DrillPhase,
  DrillScenarioDefinition,
} from './drill-types';

export interface AnalyzeDrillSuiteOptions {
  scenarioMap?: ReadonlyMap<string, DrillScenarioDefinition>;
}

function emptyCategoryCounts(): Record<DrillFailureCategory, number> {
  return {
    integrity_corruption: 0,
    missing_dependency: 0,
    version_incompatibility: 0,
    restoration_failure: 0,
    validation_failure: 0,
    rto_breach: 0,
    safety_violation: 0,
    readiness_gap: 0,
    operational_interruption: 0,
    unknown_failure: 0,
  };
}

export function analyzeSingleDrill(
  drill: DrillExecutionResult,
  options: AnalyzeDrillSuiteOptions = {},
): DrillOutcomeSummary {
  const scenario =
    options.scenarioMap?.get(drill.scenarioId) ?? getDrillScenarioById(drill.scenarioId);
  const classifications = classifyDrillFailures(
    drill,
    scenario?.expectedFailureCodes,
    options.scenarioMap,
  );

  const warningCount = drill.issues.filter((i) => i.severity === 'warning').length;
  const expectedFailureCount = classifications.filter((c) => c.expectedByScenario).length;
  const unexpectedFailureCount = classifications.filter(
    (c) => !c.expectedByScenario && c.severity !== 'low',
  ).length;

  const rtoTargetSeconds =
    scenario?.rtoTargetSeconds ??
    drill.readinessReport?.rpoRto.rtoResults.find((r) => r.tier === 'critical')?.maxRtoSeconds ??
    null;

  return {
    drillId: drill.drillId,
    scenarioId: drill.scenarioId,
    scenarioTitle: drill.scenarioTitle,
    status: drill.status,
    expectedOutcome: drill.expectedOutcome,
    matchedExpectation: drill.matchedExpectation,
    unexpectedFailureCount,
    expectedFailureCount,
    warningCount,
    totalDurationSeconds: drill.totalDurationSeconds,
    measuredRtoSeconds: drill.measuredTiming?.totalRecoverySeconds ?? null,
    rtoTargetSeconds,
    postDrillReadinessStatus: drill.readinessReport?.overallStatus ?? null,
    postDrillReadinessScore: drill.readinessReport?.score.totalScore ?? null,
    resumedFromCheckpoint: drill.resumedFromCheckpoint,
    classifications,
  };
}

export function analyzeDrillSuite(
  analysisId: string,
  analyzedAt: string,
  drills: readonly DrillExecutionResult[],
  options: AnalyzeDrillSuiteOptions = {},
): DrillSuiteAnalysis {
  const sortedDrills = [...drills].sort((a, b) => a.drillId.localeCompare(b.drillId));
  const drillSummaries = sortedDrills.map((d) => analyzeSingleDrill(d, options));
  const failuresByCategory = emptyCategoryCounts();
  const failuresByPhase: Partial<Record<DrillPhase, number>> = {};
  const actionableFindings: DrillFailureClassification[] = [];
  const measuredRtos: number[] = [];

  let passedCount = 0;
  let passedWithWarningsCount = 0;
  let failedCount = 0;
  let blockedCount = 0;
  let pausedOrAbortedCount = 0;
  let matchedCount = 0;
  let unexpectedFailureCount = 0;

  for (const summary of drillSummaries) {
    if (summary.status === 'passed') passedCount += 1;
    else if (summary.status === 'passed_with_warnings') passedWithWarningsCount += 1;
    else if (summary.status === 'failed') failedCount += 1;
    else if (summary.status === 'blocked_safety') blockedCount += 1;
    else if (summary.status === 'paused_checkpoint' || summary.status === 'aborted') {
      pausedOrAbortedCount += 1;
    }

    if (summary.matchedExpectation) matchedCount += 1;
    if (summary.measuredRtoSeconds !== null) measuredRtos.push(summary.measuredRtoSeconds);

    for (const cls of summary.classifications) {
      failuresByCategory[cls.category] += 1;
      failuresByPhase[cls.phase] = (failuresByPhase[cls.phase] ?? 0) + 1;
      if (!cls.expectedByScenario && cls.severity !== 'low') {
        unexpectedFailureCount += 1;
        actionableFindings.push(cls);
      }
    }
  }

  actionableFindings.sort(
    (a, b) =>
      DRILL_SEVERITY_RANK[a.severity] - DRILL_SEVERITY_RANK[b.severity] ||
      a.fingerprint.localeCompare(b.fingerprint) ||
      a.drillId.localeCompare(b.drillId),
  );

  const totalDrills = drillSummaries.length;
  const expectationMatchRate =
    totalDrills === 0 ? 0 : Math.round((matchedCount / totalDrills) * 10000) / 10000;
  const averageMeasuredRtoSeconds =
    measuredRtos.length === 0
      ? null
      : roundMetric(measuredRtos.reduce((sum, v) => sum + v, 0) / measuredRtos.length);
  const maxMeasuredRtoSeconds = measuredRtos.length === 0 ? null : Math.max(...measuredRtos);

  const limitations: string[] = [
    'Analysis reflects local recovery drill outputs only; cloud failover metrics are excluded.',
  ];
  if (totalDrills === 0) {
    limitations.push('No drill executions were supplied; aggregate metrics are empty.');
  }
  if (measuredRtos.length === 0 && totalDrills > 0) {
    limitations.push('No drills recorded measured RTO timing (dry-run or halted before measurement).');
  }

  return {
    analysisId,
    analyzedAt,
    totalDrills,
    passedCount,
    passedWithWarningsCount,
    failedCount,
    blockedCount,
    pausedOrAbortedCount,
    expectationMatchRate,
    unexpectedFailureCount,
    averageMeasuredRtoSeconds,
    maxMeasuredRtoSeconds,
    failuresByCategory,
    failuresByPhase,
    drillSummaries,
    actionableFindings,
    limitations,
  };
}