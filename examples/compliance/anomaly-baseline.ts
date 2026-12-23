/**
 * Calculates deterministic historical baselines including arithmetic mean,
 * population standard deviation, rolling averages, observed min/max, and
 * configurable static / percentage / std-dev bounds. Explicitly reports
 * insufficient historical data rather than fabricating baselines (ISSUE-554).
 */
import {
  BaselineConfig,
  BaselineMeasurement,
  RollingAveragePoint,
  TelemetryObservation,
  parseAnomalyTimestampMs,
  roundAnomalyNumber,
} from './anomaly-types';

/**
 * Computes rolling averages over chronologically ordered observations using
 * a trailing window of up to `windowSize` samples (inclusive of current point).
 */
export function computeRollingAverages(
  observations: readonly TelemetryObservation[],
  windowSize: number,
): RollingAveragePoint[] {
  if (windowSize <= 0 || !Number.isInteger(windowSize)) {
    throw new RangeError('rollingWindowSize must be a positive integer.');
  }

  const ordered = [...observations].sort(
    (a, b) => a.timestampMs - b.timestampMs || a.observationId.localeCompare(b.observationId),
  );
  const points: RollingAveragePoint[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const start = Math.max(0, i - windowSize + 1);
    const slice = ordered.slice(start, i + 1);
    const avg = slice.reduce((sum, item) => sum + item.value, 0) / slice.length;
    points.push({
      observationId: ordered[i].observationId,
      timestampUtc: ordered[i].timestampUtc,
      value: ordered[i].value,
      rollingAverage: roundAnomalyNumber(avg, 4),
      windowSize: slice.length,
    });
  }

  return points;
}

/**
 * Builds a BaselineMeasurement for one `(serviceId, metricName)` series from
 * historical telemetry observations filtered by the optional baseline window.
 */
export function calculateBaseline(
  observations: readonly TelemetryObservation[],
  serviceId: string,
  metricName: string,
  config: BaselineConfig,
): BaselineMeasurement {
  if (config.minSamples < 1 || !Number.isInteger(config.minSamples)) {
    throw new RangeError('minSamples must be a positive integer.');
  }

  const startMs = config.windowStartUtc ? parseAnomalyTimestampMs(config.windowStartUtc) : -Infinity;
  const endMs = config.windowEndUtc ? parseAnomalyTimestampMs(config.windowEndUtc) : Infinity;

  const series = observations
    .filter(
      (obs) =>
        obs.serviceId === serviceId &&
        obs.metricName === metricName &&
        obs.timestampMs >= startMs &&
        obs.timestampMs <= endMs,
    )
    .sort((a, b) => a.timestampMs - b.timestampMs || a.observationId.localeCompare(b.observationId));

  const unit = series[0]?.unit ?? 'unknown';
  const sourceRefs = [...new Set(series.map((o) => o.sourceRef))].sort();
  const rollingAverages =
    series.length > 0 ? computeRollingAverages(series, config.rollingWindowSize) : [];

  const insufficient = series.length < config.minSamples;
  if (insufficient) {
    return {
      serviceId,
      metricName,
      unit,
      windowStartUtc: series[0]?.timestampUtc ?? config.windowStartUtc ?? null,
      windowEndUtc: series[series.length - 1]?.timestampUtc ?? config.windowEndUtc ?? null,
      sampleCount: series.length,
      requiredMinSamples: config.minSamples,
      sufficient: false,
      insufficientDataReason: `Received ${series.length} historical sample(s); minimum required is ${config.minSamples}.`,
      mean: null,
      stdDev: null,
      minObserved: series.length > 0 ? Math.min(...series.map((s) => s.value)) : null,
      maxObserved: series.length > 0 ? Math.max(...series.map((s) => s.value)) : null,
      latestRollingAverage:
        rollingAverages.length > 0
          ? rollingAverages[rollingAverages.length - 1].rollingAverage
          : null,
      rollingAverages,
      stdDevLowerBound: null,
      stdDevUpperBound: null,
      pctLowerBound: null,
      pctUpperBound: null,
      staticMinThreshold: config.staticMinThreshold ?? null,
      staticMaxThreshold: config.staticMaxThreshold ?? null,
      expectedIntervalSeconds: config.expectedIntervalSeconds,
      sourceRefs,
    };
  }

  const values = series.map((o) => o.value);
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = sum / values.length;
  const variance = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / values.length;
  const stdDev = Math.sqrt(variance);

  const minObserved = Math.min(...values);
  const maxObserved = Math.max(...values);

  const stdDevLowerBound = roundAnomalyNumber(mean - config.stdDevThreshold * stdDev, 4);
  const stdDevUpperBound = roundAnomalyNumber(mean + config.stdDevThreshold * stdDev, 4);

  const pctDelta = Math.abs(mean) * (config.percentageDeviationThreshold / 100);
  const pctLowerBound = roundAnomalyNumber(mean - pctDelta, 4);
  const pctUpperBound = roundAnomalyNumber(mean + pctDelta, 4);

  return {
    serviceId,
    metricName,
    unit,
    windowStartUtc: series[0].timestampUtc,
    windowEndUtc: series[series.length - 1].timestampUtc,
    sampleCount: series.length,
    requiredMinSamples: config.minSamples,
    sufficient: true,
    insufficientDataReason: null,
    mean: roundAnomalyNumber(mean, 4),
    stdDev: roundAnomalyNumber(stdDev, 4),
    minObserved: roundAnomalyNumber(minObserved, 4),
    maxObserved: roundAnomalyNumber(maxObserved, 4),
    latestRollingAverage:
      rollingAverages.length > 0
        ? rollingAverages[rollingAverages.length - 1].rollingAverage
        : null,
    rollingAverages,
    stdDevLowerBound,
    stdDevUpperBound,
    pctLowerBound,
    pctUpperBound,
    staticMinThreshold: config.staticMinThreshold ?? null,
    staticMaxThreshold: config.staticMaxThreshold ?? null,
    expectedIntervalSeconds: config.expectedIntervalSeconds,
    sourceRefs,
  };
}

/** Calculates baselines across every `(serviceId, metricName)` present in `observations`. */
export function calculateBaselinesForAllSeries(
  observations: readonly TelemetryObservation[],
  configByMetric: Readonly<Record<string, BaselineConfig>>,
  defaultConfig: BaselineConfig,
): BaselineMeasurement[] {
  const seriesKeys = new Set<string>();
  for (const obs of observations) {
    seriesKeys.add(`${obs.serviceId}::${obs.metricName}`);
  }

  return [...seriesKeys].sort().map((key) => {
    const [serviceId, metricName] = key.split('::');
    const cfg = configByMetric[metricName] ?? defaultConfig;
    return calculateBaseline(observations, serviceId, metricName, cfg);
  });
}