/**
 * Detects recovery drill regressions across baseline vs current runs and flags
 * recurrences of previously verified or closed remediations (ISSUE-549).
 */
import {
  DRILL_SEVERITY_RANK,
  DrillRegressionAlert,
  DrillRegressionReport,
  DrillRegressionThresholds,
  DrillRemediationRecord,
  roundMetric,
} from './drill-analysis-types';
import { classifyDrillFailures } from './drill-failure-classifier';
import { DrillExecutionResult, DrillScenarioDefinition } from './drill-types';

export const DEFAULT_REGRESSION_THRESHOLDS: DrillRegressionThresholds = {
  maxRtoIncreaseSeconds: 30,
  maxRtoIncreaseRatio: 0.25,
  maxReadinessScoreDrop: 10,
};

export interface DetectDrillRegressionsInput {
  reportId: string;
  detectedAt: string;
  baselineDrills: readonly DrillExecutionResult[];
  currentDrills: readonly DrillExecutionResult[];
  remediations?: readonly DrillRemediationRecord[];
  thresholds?: Partial<DrillRegressionThresholds>;
  scenarioMap?: ReadonlyMap<string, DrillScenarioDefinition>;
}

function isPassingStatus(status: DrillExecutionResult['status']): boolean {
  return status === 'passed' || status === 'passed_with_warnings';
}

function latestByScenario(
  drills: readonly DrillExecutionResult[],
): Map<string, DrillExecutionResult> {
  const map = new Map<string, DrillExecutionResult>();
  for (const d of drills) {
    const existing = map.get(d.scenarioId);
    if (!existing || d.completedAt >= existing.completedAt) {
      map.set(d.scenarioId, d);
    }
  }
  return map;
}

export function detectDrillRegressions(
  input: DetectDrillRegressionsInput,
): DrillRegressionReport {
  const thresholds: DrillRegressionThresholds = {
    ...DEFAULT_REGRESSION_THRESHOLDS,
    ...input.thresholds,
  };

  const baselineMap = latestByScenario(input.baselineDrills);
  const alerts: DrillRegressionAlert[] = [];
  const regressedScenarios = new Set<string>();
  const resolvedRemediations = (input.remediations ?? []).filter(
    (r) => r.status === 'verified' || r.status === 'closed',
  );

  let alertSeq = 1;
  const pushAlert = (alert: Omit<DrillRegressionAlert, 'alertId' | 'detectedAt'>): void => {
    alerts.push({
      ...alert,
      alertId: `reg-${input.reportId}-${alertSeq}`,
      detectedAt: input.detectedAt,
    });
    alertSeq += 1;
    regressedScenarios.add(alert.scenarioId);
  };

  for (const current of [...input.currentDrills].sort((a, b) =>
    a.drillId.localeCompare(b.drillId),
  )) {
    const baseline = baselineMap.get(current.scenarioId);
    const currentClassifications = classifyDrillFailures(current, undefined, input.scenarioMap);

    // 1. Recurring failures linked to previously verified or closed remediations.
    for (const cls of currentClassifications) {
      const matchedRem = resolvedRemediations.find((rem) =>
        rem.linkedFailureFingerprints.includes(cls.fingerprint),
      );
      if (matchedRem) {
        pushAlert({
          regressionType: 'previously_resolved_failure',
          severity: 'critical',
          scenarioId: current.scenarioId,
          baselineDrillId: baseline?.drillId ?? null,
          currentDrillId: current.drillId,
          fingerprint: cls.fingerprint,
          linkedRemediationId: matchedRem.remediationId,
          message:
            `Failure "${cls.fingerprint}" linked to ${matchedRem.status} remediation ` +
            `"${matchedRem.remediationId}" recurred in drill "${current.drillId}".`,
          evidence: {
            remediationStatus: matchedRem.status,
            issueCode: cls.issueCode,
            phase: cls.phase,
          },
        });
      }
    }

    // 2. Safety guard regressions.
    if (
      current.status === 'blocked_safety' &&
      (!baseline || baseline.status !== 'blocked_safety')
    ) {
      pushAlert({
        regressionType: 'safety_guard_regression',
        severity: 'critical',
        scenarioId: current.scenarioId,
        baselineDrillId: baseline?.drillId ?? null,
        currentDrillId: current.drillId,
        fingerprint: `safety_violation:preflight_safety:${current.scenarioId}`,
        message: `Scenario "${current.scenarioId}" regressed to blocked_safety in drill "${current.drillId}".`,
        evidence: {
          baselineStatus: baseline?.status ?? null,
          currentStatus: current.status,
        },
      });
    }

    if (!baseline) {
      continue;
    }

    const baselineClassifications = classifyDrillFailures(baseline, undefined, input.scenarioMap);
    const baselineFingerprints = new Set(baselineClassifications.map((c) => c.fingerprint));

    // 3. Pass -> Fail transitions.
    if (
      isPassingStatus(baseline.status) &&
      !isPassingStatus(current.status) &&
      current.status !== 'blocked_safety' &&
      current.status !== current.expectedOutcome
    ) {
      pushAlert({
        regressionType: 'pass_to_fail_transition',
        severity: 'critical',
        scenarioId: current.scenarioId,
        baselineDrillId: baseline.drillId,
        currentDrillId: current.drillId,
        fingerprint: `status_transition:${current.scenarioId}:${current.status}`,
        message:
          `Scenario "${current.scenarioId}" regressed from "${baseline.status}" ` +
          `("${baseline.drillId}") to "${current.status}" ("${current.drillId}").`,
        evidence: {
          baselineStatus: baseline.status,
          currentStatus: current.status,
        },
      });
    }

    // 4. New unexpected failures not seen in baseline.
    for (const cls of currentClassifications) {
      if (
        !cls.expectedByScenario &&
        cls.severity !== 'low' &&
        !baselineFingerprints.has(cls.fingerprint)
      ) {
        pushAlert({
          regressionType: 'new_unexpected_failure',
          severity: cls.severity,
          scenarioId: current.scenarioId,
          baselineDrillId: baseline.drillId,
          currentDrillId: current.drillId,
          fingerprint: cls.fingerprint,
          message: `New unexpected failure "${cls.fingerprint}" appeared in drill "${current.drillId}".`,
          evidence: {
            issueCode: cls.issueCode,
            phase: cls.phase,
            datasetId: cls.datasetId ?? null,
          },
        });
      }
    }

    // 5. RTO degradation beyond both absolute and proportional thresholds.
    const baseRto = baseline.measuredTiming?.totalRecoverySeconds;
    const currRto = current.measuredTiming?.totalRecoverySeconds;
    if (baseRto !== undefined && currRto !== undefined && currRto > baseRto) {
      const deltaSeconds = roundMetric(currRto - baseRto);
      const ratio = baseRto > 0 ? roundMetric(deltaSeconds / baseRto) : 1;
      if (
        deltaSeconds > thresholds.maxRtoIncreaseSeconds &&
        ratio > thresholds.maxRtoIncreaseRatio
      ) {
        pushAlert({
          regressionType: 'rto_degradation',
          severity: ratio >= 0.75 ? 'high' : 'medium',
          scenarioId: current.scenarioId,
          baselineDrillId: baseline.drillId,
          currentDrillId: current.drillId,
          fingerprint: `rto_degradation:${current.scenarioId}`,
          message:
            `Measured RTO for "${current.scenarioId}" increased from ${baseRto}s to ${currRto}s ` +
            `(+${deltaSeconds}s / +${roundMetric(ratio * 100)}%).`,
          evidence: {
            baselineRtoSeconds: baseRto,
            currentRtoSeconds: currRto,
            deltaSeconds,
            increaseRatio: ratio,
          },
        });
      }
    }

    // 6. Post-drill DR readiness score drops.
    const baseScore = baseline.readinessReport?.score.totalScore;
    const currScore = current.readinessReport?.score.totalScore;
    if (baseScore !== undefined && currScore !== undefined) {
      const drop = baseScore - currScore;
      if (drop > thresholds.maxReadinessScoreDrop) {
        pushAlert({
          regressionType: 'readiness_score_drop',
          severity: drop >= 25 ? 'high' : 'medium',
          scenarioId: current.scenarioId,
          baselineDrillId: baseline.drillId,
          currentDrillId: current.drillId,
          fingerprint: `readiness_score_drop:${current.scenarioId}`,
          message:
            `Post-drill readiness score for "${current.scenarioId}" dropped from ` +
            `${baseScore} to ${currScore} (-${drop}).`,
          evidence: {
            baselineScore: baseScore,
            currentScore: currScore,
            drop,
          },
        });
      }
    }
  }

  alerts.sort(
    (a, b) =>
      DRILL_SEVERITY_RANK[a.severity] - DRILL_SEVERITY_RANK[b.severity] ||
      a.scenarioId.localeCompare(b.scenarioId) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );

  return {
    reportId: input.reportId,
    detectedAt: input.detectedAt,
    baselineDrillCount: input.baselineDrills.length,
    currentDrillCount: input.currentDrills.length,
    thresholds,
    alerts,
    regressedScenarioIds: [...regressedScenarios].sort((a, b) => a.localeCompare(b)),
    hasCriticalRegression: alerts.some((a) => a.severity === 'critical'),
  };
}