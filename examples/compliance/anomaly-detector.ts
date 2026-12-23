/**
 * Configurable multi-method telemetry anomaly detector operating separately
 * from incident correlation (ISSUE-554).
 *
 * Detection method limitations:
 * - static_threshold: ignores seasonal or shifting traffic profiles.
 * - std_dev: sensitive to outliers and non-Gaussian / zero-variance series.
 * - percentage_deviation: noisy when historical mean is near zero.
 * - rolling_average_spike: lags during sustained step changes.
 * - rate_of_change: can over-trigger on expected bursty batch jobs.
 * - state_change: captures binary transitions without root-cause context.
 * - missing_interval: cannot distinguish network loss from quiet idle services.
 */
import { calculateBaseline } from './anomaly-baseline';
import {
  ANOMALY_SEVERITY_RANK,
  AnomalyDetectionMethod,
  AnomalyDetectionResult,
  AnomalyFinding,
  AnomalyRule,
  BaselineConfig,
  BaselineMeasurement,
  InsufficientBaselineNotice,
  TelemetryObservation,
  roundAnomalyNumber,
} from './anomaly-types';

export const DEFAULT_ANOMALY_RULES: readonly AnomalyRule[] = [
  {
    ruleId: 'rule-audit-delay',
    metricName: 'audit.processing_delay_ms',
    pattern: 'processing_delay_spike',
    direction: 'above',
    enabledMethods: ['static_threshold', 'std_dev', 'percentage_deviation', 'rolling_average_spike', 'missing_interval'],
    severity: 'high',
    staticMax: 1000,
    stdDevThreshold: 4,
    percentageDeviationThreshold: 100,
    rollingSpikePercentThreshold: 100,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects sudden increases in audit-event processing delay.',
    methodLimitations: 'Static and z-score thresholds may fire during planned historical replays.',
  },
  {
    ruleId: 'rule-retrieval-success',
    metricName: 'evidence.retrieval_success_rate',
    pattern: 'retrieval_success_drop',
    direction: 'below',
    enabledMethods: ['static_threshold', 'std_dev', 'percentage_deviation', 'missing_interval'],
    severity: 'high',
    staticMin: 95,
    stdDevThreshold: 4,
    percentageDeviationThreshold: 3,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects unexpected drops in evidence retrieval success percentage.',
    methodLimitations: 'Low request volumes can amplify single-failure percentage drops.',
  },
  {
    ruleId: 'rule-request-latency',
    metricName: 'request.latency_p99_ms',
    pattern: 'latency_anomaly',
    direction: 'above',
    enabledMethods: ['static_threshold', 'std_dev', 'percentage_deviation', 'rolling_average_spike', 'missing_interval'],
    severity: 'high',
    staticMax: 1000,
    stdDevThreshold: 4,
    percentageDeviationThreshold: 100,
    rollingSpikePercentThreshold: 100,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects abnormal p99 request latency spikes.',
    methodLimitations: 'Tail latency percentiles are sensitive to small sample counts.',
  },
  {
    ruleId: 'rule-queue-depth',
    metricName: 'queue.depth',
    pattern: 'queue_backlog_growth',
    direction: 'above',
    enabledMethods: ['static_threshold', 'std_dev', 'rate_of_change', 'missing_interval'],
    severity: 'high',
    staticMax: 200,
    stdDevThreshold: 4,
    growthRatePerMinuteThreshold: 100,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects rapid compliance queue backlog growth.',
    methodLimitations: 'Batch ingestion bursts may briefly mimic stalled queue workers.',
  },
  {
    ruleId: 'rule-service-availability',
    metricName: 'service.availability',
    pattern: 'availability_change',
    direction: 'below',
    enabledMethods: ['static_threshold', 'state_change', 'missing_interval'],
    severity: 'critical',
    staticMin: 99,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects unexpected service availability drops.',
    methodLimitations: 'Synthetic probe availability does not reflect end-user reachability.',
  },
  {
    ruleId: 'rule-failure-rate',
    metricName: 'audit.failure_rate',
    pattern: 'failure_rate_increase',
    direction: 'above',
    enabledMethods: ['static_threshold', 'std_dev', 'percentage_deviation', 'missing_interval'],
    severity: 'high',
    staticMax: 5,
    stdDevThreshold: 4,
    percentageDeviationThreshold: 150,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects unusual increases in compliance processing failure rates.',
    methodLimitations: 'Percentage deviation becomes sensitive when baseline failure rate is near zero.',
  },
  {
    ruleId: 'rule-dependency-health',
    metricName: 'dependency.health',
    pattern: 'dependency_degradation',
    direction: 'change',
    enabledMethods: ['state_change', 'static_threshold', 'missing_interval'],
    severity: 'critical',
    staticMin: 1,
    expectedIntervalSeconds: 60,
    intervalToleranceRatio: 1.5,
    minBaselineSamples: 5,
    rollingWindowSize: 3,
    description: 'Detects binary dependency health degradation (1 -> 0).',
    methodLimitations: 'Probe flaps do not distinguish upstream outage from local network loss.',
  },
];

export interface DetectAnomaliesInput {
  historicalObservations: readonly TelemetryObservation[];
  evaluationObservations: readonly TelemetryObservation[];
  rules: readonly AnomalyRule[];
  evaluatedAt: string;
  defaultMinBaselineSamples?: number;
}

function directionViolated(
  direction: AnomalyRule['direction'],
  observed: number,
  reference: number,
): boolean {
  if (direction === 'above') return observed > reference;
  if (direction === 'below') return observed < reference;
  return observed !== reference;
}

export function detectAnomalies(input: DetectAnomaliesInput): AnomalyDetectionResult {
  const ruleByMetric = new Map<string, AnomalyRule[]>();
  for (const rule of input.rules) {
    const list = ruleByMetric.get(rule.metricName) ?? [];
    list.push(rule);
    ruleByMetric.set(rule.metricName, list);
  }

  // Group both historical and evaluation series by (serviceId, metricName).
  const seriesKeys = new Set<string>();
  for (const obs of [...input.historicalObservations, ...input.evaluationObservations]) {
    seriesKeys.add(`${obs.serviceId}::${obs.metricName}`);
  }

  const baselines: BaselineMeasurement[] = [];
  const insufficientData: InsufficientBaselineNotice[] = [];
  const findings: AnomalyFinding[] = [];
  let seq = 1;

  for (const key of [...seriesKeys].sort()) {
    const [serviceId, metricName] = key.split('::');
    const matchingRules = ruleByMetric.get(metricName) ?? [];
    const primaryRule = matchingRules[0];

    const baselineConfig: BaselineConfig = {
      minSamples: primaryRule?.minBaselineSamples ?? input.defaultMinBaselineSamples ?? 5,
      rollingWindowSize: primaryRule?.rollingWindowSize ?? 3,
      stdDevThreshold: primaryRule?.stdDevThreshold ?? 4,
      percentageDeviationThreshold: primaryRule?.percentageDeviationThreshold ?? 100,
      expectedIntervalSeconds: primaryRule?.expectedIntervalSeconds ?? 60,
      intervalToleranceRatio: primaryRule?.intervalToleranceRatio ?? 1.5,
      staticMinThreshold: primaryRule?.staticMin,
      staticMaxThreshold: primaryRule?.staticMax,
    };

    const baseline = calculateBaseline(
      input.historicalObservations,
      serviceId,
      metricName,
      baselineConfig,
    );
    baselines.push(baseline);

    if (!baseline.sufficient) {
      insufficientData.push({
        serviceId,
        metricName,
        sampleCount: baseline.sampleCount,
        requiredMinSamples: baseline.requiredMinSamples,
        reason: baseline.insufficientDataReason ?? 'Insufficient baseline samples.',
      });
    }

    const evalSeries = input.evaluationObservations
      .filter((o) => o.serviceId === serviceId && o.metricName === metricName)
      .sort((a, b) => a.timestampMs - b.timestampMs || a.observationId.localeCompare(b.observationId));

    if (evalSeries.length === 0 || matchingRules.length === 0) {
      continue;
    }

    const histSeries = input.historicalObservations
      .filter((o) => o.serviceId === serviceId && o.metricName === metricName)
      .sort((a, b) => a.timestampMs - b.timestampMs || a.observationId.localeCompare(b.observationId));

    for (const rule of matchingRules) {
      // 1. Missing/irregular telemetry intervals inside evaluation series.
      if (rule.enabledMethods.includes('missing_interval') && evalSeries.length >= 2) {
        const expectedSec = rule.expectedIntervalSeconds ?? 60;
        const maxAllowedSec = expectedSec * (rule.intervalToleranceRatio ?? 1.5);
        for (let i = 1; i < evalSeries.length; i += 1) {
          const prev = evalSeries[i - 1];
          const curr = evalSeries[i];
          const gapSec = roundAnomalyNumber((curr.timestampMs - prev.timestampMs) / 1000);
          if (gapSec > maxAllowedSec) {
            const missed = Math.max(1, Math.floor(gapSec / expectedSec) - 1);
            findings.push({
              findingId: `anom-${String(seq++).padStart(4, '0')}`,
              ruleId: rule.ruleId,
              serviceId,
              metricName,
              pattern: 'irregular_interval',
              severity: 'medium',
              detectionMethod: 'missing_interval',
              triggeredMethods: ['missing_interval'],
              windowStartUtc: prev.timestampUtc,
              windowEndUtc: curr.timestampUtc,
              timestampMs: curr.timestampMs,
              observedValue: gapSec,
              expectedValue: expectedSec,
              unit: 's',
              deviationPercent: roundAnomalyNumber(((gapSec - expectedSec) / expectedSec) * 100),
              zScore: null,
              summary:
                `Irregular interval of ${gapSec}s (~${missed} missed sample(s)) for ` +
                `${serviceId}/${metricName} between ${prev.timestampUtc} and ${curr.timestampUtc}.`,
              evidence: [
                `Expected interval ${expectedSec}s (tolerance ratio ${rule.intervalToleranceRatio ?? 1.5}).`,
                `Previous sample ${prev.observationId} at ${prev.timestampUtc}; next sample ${curr.observationId} at ${curr.timestampUtc}.`,
              ],
              sourceRefs: [prev.sourceRef, curr.sourceRef],
              limitations:
                'Gap detection cannot distinguish silent idle periods from dropped telemetry.',
            });
          }
        }
      }

      // Maintain rolling tail starting from historical end.
      const rollingWindowSize = rule.rollingWindowSize ?? 3;
      const rollingTail: number[] = histSeries
        .slice(-rollingWindowSize)
        .map((o) => o.value);
      let prevObs: TelemetryObservation | null =
        histSeries.length > 0 ? histSeries[histSeries.length - 1] : null;

      for (const obs of evalSeries) {
        const triggeredMethods: AnomalyDetectionMethod[] = [];
        const evidence: string[] = [];
        let zScore: number | null = null;
        let deviationPercent: number | null = null;
        let expectedValue: number | null = baseline.mean;

        // Static thresholds work even when historical baseline is insufficient.
        if (rule.enabledMethods.includes('static_threshold')) {
          if (rule.staticMax !== undefined && obs.value > rule.staticMax) {
            triggeredMethods.push('static_threshold');
            expectedValue = expectedValue ?? rule.staticMax;
            evidence.push(
              `Value ${obs.value} ${obs.unit} exceeded static max threshold ${rule.staticMax} ${obs.unit}.`,
            );
          } else if (rule.staticMin !== undefined && obs.value < rule.staticMin) {
            triggeredMethods.push('static_threshold');
            expectedValue = expectedValue ?? rule.staticMin;
            evidence.push(
              `Value ${obs.value} ${obs.unit} fell below static min threshold ${rule.staticMin} ${obs.unit}.`,
            );
          }
        }

        // State change check (e.g., dependency health 1 -> 0 or availability drop).
        if (rule.enabledMethods.includes('state_change') && prevObs !== null) {
          if (rule.direction === 'change' && obs.value < prevObs.value) {
            triggeredMethods.push('state_change');
            expectedValue = prevObs.value;
            evidence.push(
              `State degraded from ${prevObs.value} (${prevObs.timestampUtc}) to ${obs.value} (${obs.timestampUtc}).`,
            );
          } else if (
            rule.direction === 'below' &&
            prevObs.value - obs.value >= 1
          ) {
            triggeredMethods.push('state_change');
            expectedValue = prevObs.value;
            evidence.push(
              `Unexpected drop from ${prevObs.value} to ${obs.value} ${obs.unit} vs prior sample.`,
            );
          }
        }

        // Statistical baseline checks require sufficient historical data.
        if (baseline.sufficient && baseline.mean !== null && baseline.stdDev !== null) {
          if (
            rule.enabledMethods.includes('std_dev') &&
            directionViolated(rule.direction, obs.value, baseline.mean)
          ) {
            const threshold = rule.stdDevThreshold ?? 4;
            if (baseline.stdDev > 0) {
              const computedZ = (obs.value - baseline.mean) / baseline.stdDev;
              if (Math.abs(computedZ) >= threshold) {
                zScore = roundAnomalyNumber(computedZ, 2);
                triggeredMethods.push('std_dev');
                evidence.push(
                  `z-score ${zScore} exceeds threshold ±${threshold} (baseline mean=${baseline.mean}, stdDev=${baseline.stdDev}).`,
                );
              }
            } else if (obs.value !== baseline.mean) {
              triggeredMethods.push('std_dev');
              evidence.push(
                `Value ${obs.value} deviates from zero-variance baseline mean=${baseline.mean} (stdDev=0; z-score undefined).`,
              );
            }
          }

          if (
            rule.enabledMethods.includes('percentage_deviation') &&
            baseline.mean !== 0 &&
            directionViolated(rule.direction, obs.value, baseline.mean)
          ) {
            const pct = ((obs.value - baseline.mean) / Math.abs(baseline.mean)) * 100;
            const thresholdPct = rule.percentageDeviationThreshold ?? 100;
            if (Math.abs(pct) >= thresholdPct) {
              deviationPercent = roundAnomalyNumber(pct, 2);
              triggeredMethods.push('percentage_deviation');
              evidence.push(
                `Deviation ${deviationPercent}% from baseline mean ${baseline.mean} exceeds threshold ${thresholdPct}%.`,
              );
            }
          }
        }

        // Rolling average spike check (uses trailing samples before current observation).
        if (
          rule.enabledMethods.includes('rolling_average_spike') &&
          rollingTail.length > 0
        ) {
          const priorAvg = rollingTail.reduce((s, v) => s + v, 0) / rollingTail.length;
          if (priorAvg !== 0 && directionViolated(rule.direction, obs.value, priorAvg)) {
            const spikePct = ((obs.value - priorAvg) / Math.abs(priorAvg)) * 100;
            const spikeThreshold = rule.rollingSpikePercentThreshold ?? 100;
            if (Math.abs(spikePct) >= spikeThreshold) {
              if (deviationPercent === null) {
                deviationPercent = roundAnomalyNumber(spikePct, 2);
              }
              triggeredMethods.push('rolling_average_spike');
              evidence.push(
                `Value ${obs.value} spiked ${roundAnomalyNumber(spikePct, 2)}% vs trailing rolling avg ${roundAnomalyNumber(priorAvg, 2)}.`,
              );
            }
          }
        }

        // Rate-of-change check (e.g., rapid queue backlog growth per minute).
        if (rule.enabledMethods.includes('rate_of_change') && prevObs !== null) {
          const deltaMin = (obs.timestampMs - prevObs.timestampMs) / 60000;
          if (deltaMin > 0) {
            const ratePerMin = (obs.value - prevObs.value) / deltaMin;
            const rateThreshold = rule.growthRatePerMinuteThreshold ?? 100;
            if (
              (rule.direction === 'above' && ratePerMin >= rateThreshold) ||
              (rule.direction === 'below' && ratePerMin <= -rateThreshold) ||
              (rule.direction === 'both' && Math.abs(ratePerMin) >= rateThreshold)
            ) {
              triggeredMethods.push('rate_of_change');
              evidence.push(
                `Rate of change ${roundAnomalyNumber(ratePerMin, 2)} ${obs.unit}/min exceeds threshold ${rateThreshold} ${obs.unit}/min.`,
              );
            }
          }
        }

        // Update trailing window and previous point for next sample.
        rollingTail.push(obs.value);
        if (rollingTail.length > rollingWindowSize) {
          rollingTail.shift();
        }
        prevObs = obs;

        if (triggeredMethods.length === 0) {
          continue;
        }

        const primaryMethod = triggeredMethods[0];
        if (deviationPercent === null && baseline.mean !== null && baseline.mean !== 0) {
          deviationPercent = roundAnomalyNumber(
            ((obs.value - baseline.mean) / Math.abs(baseline.mean)) * 100,
            2,
          );
        }

        findings.push({
          findingId: `anom-${String(seq++).padStart(4, '0')}`,
          ruleId: rule.ruleId,
          serviceId,
          metricName,
          pattern: rule.pattern,
          severity: rule.severity,
          detectionMethod: primaryMethod,
          triggeredMethods,
          windowStartUtc: obs.timestampUtc,
          windowEndUtc: obs.timestampUtc,
          timestampMs: obs.timestampMs,
          observedValue: obs.value,
          expectedValue,
          unit: obs.unit,
          deviationPercent,
          zScore,
          summary:
            `${rule.pattern} on ${serviceId}/${metricName}: observed ${obs.value} ${obs.unit}` +
            (expectedValue !== null ? ` (expected ~${expectedValue} ${obs.unit})` : '') +
            ` via ${triggeredMethods.join(', ')}.`,
          evidence,
          sourceRefs: [obs.sourceRef],
          limitations: rule.methodLimitations,
        });
      }
    }
  }

  findings.sort(
    (a, b) =>
      a.timestampMs - b.timestampMs ||
      ANOMALY_SEVERITY_RANK[a.severity] - ANOMALY_SEVERITY_RANK[b.severity] ||
      a.serviceId.localeCompare(b.serviceId) ||
      a.findingId.localeCompare(b.findingId),
  );

  return {
    evaluatedAt: input.evaluatedAt,
    baselines,
    findings,
    insufficientData,
  };
}