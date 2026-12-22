import { validateReportingPeriod } from './analytics-model';
import { aggregateEvidence, deduplicateEvidence, formatUtcTimeBucket } from './evidence-aggregator';
import {
  DataCompletenessState,
  EvidenceRecord,
  PeriodComparison,
  PeriodDelta,
  ReportingPeriod,
  TimeInterval,
  TimeSeriesPoint,
  TrendAnalysisResult,
} from './types';

function computeCompletenessState(
  records: EvidenceRecord[],
  minCompletenessPct: number = 90,
): DataCompletenessState {
  if (records.length === 0) return 'empty';
  const avgPct = (records.reduce((s, r) => s + r.completenessScore, 0) / records.length) * 100;
  const hasMissing = records.some(
    (r) =>
      r.completenessScore < 1 ||
      (r.missingCategories && r.missingCategories.length > 0) ||
      r.integrityStatus === 'incomplete' ||
      r.integrityStatus === 'missing_verification',
  );
  if (avgPct < minCompletenessPct || hasMissing) {
    return 'partial';
  }
  return 'complete';
}

export function generateTimeSeries(
  rawRecords: EvidenceRecord[],
  interval: TimeInterval,
  period?: ReportingPeriod,
): TimeSeriesPoint[] {
  if (period) {
    validateReportingPeriod(period);
  }
  const { unique: deduped } = deduplicateEvidence(rawRecords);
  const inPeriod = period
    ? deduped.filter((r) => r.timestamp >= period.start && r.timestamp < period.end)
    : deduped;

  const agg = aggregateEvidence(inPeriod, { dimensions: ['time_period'], interval });
  const grouped = new Map<string, EvidenceRecord[]>();
  for (const r of inPeriod) {
    const key = formatUtcTimeBucket(r.timestamp, interval);
    const list = grouped.get(key);
    if (list) list.push(r);
    else grouped.set(key, [r]);
  }

  return agg.bucketsByDimension.time_period.map((bucket) => {
    const bucketRecords = grouped.get(bucket.key) ?? [];
    return {
      bucketKey: bucket.key,
      interval,
      recordCount: bucket.totalRecords,
      workflowCount: bucket.uniqueWorkflowCount,
      approvalRate: bucket.approvalRate,
      rejectionRate: bucket.rejectionRate,
      manualReviewRate: bucket.manualReviewRate,
      manualReviewVolume: bucket.evaluationCounts.manualReview,
      evidenceCompletenessRate: bucket.completenessRate,
      integrityFailureCount: bucket.failedVerificationCount,
      missingVerificationCount: bucket.integrityBreakdown.missingVerification,
      dataCompleteness: computeCompletenessState(bucketRecords),
      sourceEvidenceIds: bucket.sourceEvidenceIds,
    };
  });
}

export interface ComparePeriodsOptions {
  significanceThresholdPct?: number;
  minCompletenessRate?: number;
  minSampleSize?: number;
}

function summarizePeriodRates(records: EvidenceRecord[]): {
  sampleSize: number;
  approvalRate: number | null;
  rejectionRate: number | null;
  manualReviewRate: number | null;
  completenessRate: number | null;
} {
  const { unique } = deduplicateEvidence(records);
  if (unique.length === 0) {
    return {
      sampleSize: 0,
      approvalRate: null,
      rejectionRate: null,
      manualReviewRate: null,
      completenessRate: null,
    };
  }
  const evaluated = unique.filter((r) => r.evaluationOutcome !== undefined);
  const pct = (n: number, d: number) => (d === 0 ? null : Number(((n / d) * 100).toFixed(2)));
  const approved = evaluated.filter((r) => r.evaluationOutcome === 'approved').length;
  const rejected = evaluated.filter((r) => r.evaluationOutcome === 'rejected').length;
  const manual = evaluated.filter((r) => r.evaluationOutcome === 'manual_review').length;
  const completeness = Number(
    ((unique.reduce((s, r) => s + r.completenessScore, 0) / unique.length) * 100).toFixed(2),
  );

  return {
    sampleSize: unique.length,
    approvalRate: pct(approved, evaluated.length),
    rejectionRate: pct(rejected, evaluated.length),
    manualReviewRate: pct(manual, evaluated.length),
    completenessRate: completeness,
  };
}

/**
 * Compares current and previous reporting periods, flagging significant metric
 * shifts and distinguishing actual behavioral changes from incomplete data.
 */
export function comparePeriods(
  currentRecords: EvidenceRecord[],
  previousRecords: EvidenceRecord[],
  currentPeriod: ReportingPeriod,
  previousPeriod: ReportingPeriod,
  options: ComparePeriodsOptions = {},
): PeriodComparison {
  validateReportingPeriod(currentPeriod);
  validateReportingPeriod(previousPeriod);

  const threshold = options.significanceThresholdPct ?? 10;
  const minCompleteness = options.minCompletenessRate ?? 85;
  const minSample = options.minSampleSize ?? 3;

  const curr = summarizePeriodRates(currentRecords);
  const prev = summarizePeriodRates(previousRecords);

  const buildDelta = (
    metric: string,
    currentValue: number | null,
    previousValue: number | null,
  ): PeriodDelta => {
    if (currentValue === null || previousValue === null) {
      return { metric, currentValue, previousValue, absoluteDelta: null, significant: false };
    }
    const absoluteDelta = Number((currentValue - previousValue).toFixed(2));
    return {
      metric,
      currentValue,
      previousValue,
      absoluteDelta,
      significant: Math.abs(absoluteDelta) >= threshold,
    };
  };

  const deltas: PeriodDelta[] = [
    buildDelta('approvalRate', curr.approvalRate, prev.approvalRate),
    buildDelta('rejectionRate', curr.rejectionRate, prev.rejectionRate),
    buildDelta('manualReviewRate', curr.manualReviewRate, prev.manualReviewRate),
    buildDelta('completenessRate', curr.completenessRate, prev.completenessRate),
  ];

  const warnings: string[] = [];
  const incompleteData =
    curr.sampleSize < minSample ||
    prev.sampleSize < minSample ||
    (curr.completenessRate !== null && curr.completenessRate < minCompleteness) ||
    (prev.completenessRate !== null && prev.completenessRate < minCompleteness) ||
    curr.completenessRate === null ||
    prev.completenessRate === null;

  if (curr.sampleSize < minSample || prev.sampleSize < minSample) {
    warnings.push(
      `Insufficient sample size for reliable period comparison (current=${curr.sampleSize}, previous=${prev.sampleSize}, min=${minSample}).`,
    );
  }
  if (
    (curr.completenessRate !== null && curr.completenessRate < minCompleteness) ||
    (prev.completenessRate !== null && prev.completenessRate < minCompleteness)
  ) {
    warnings.push(
      `Incomplete evidence collection detected (current=${curr.completenessRate ?? 'N/A'}%, previous=${prev.completenessRate ?? 'N/A'}%); observed rate shifts may reflect missing data rather than policy behavior.`,
    );
  }

  const hasSignificantRateShift = deltas
    .filter((d) => d.metric !== 'completenessRate')
    .some((d) => d.significant);

  let changeAttribution: PeriodComparison['changeAttribution'] = 'no_significant_change';
  if (incompleteData) {
    changeAttribution = 'inconclusive_incomplete_data';
  } else if (hasSignificantRateShift) {
    changeAttribution = 'observed_shift';
  }

  return {
    currentPeriod,
    previousPeriod,
    currentSampleSize: curr.sampleSize,
    previousSampleSize: prev.sampleSize,
    currentCompletenessRate: curr.completenessRate,
    previousCompletenessRate: prev.completenessRate,
    changeAttribution,
    deltas,
    warnings,
  };
}

export function analyzeTrends(
  currentRecords: EvidenceRecord[],
  interval: TimeInterval,
  options: {
    period?: ReportingPeriod;
    previousRecords?: EvidenceRecord[];
    previousPeriod?: ReportingPeriod;
    comparisonOptions?: ComparePeriodsOptions;
  } = {},
): TrendAnalysisResult {
  const points = generateTimeSeries(currentRecords, interval, options.period);
  const periodComparison =
    options.period && options.previousPeriod && options.previousRecords
      ? comparePeriods(
          currentRecords,
          options.previousRecords,
          options.period,
          options.previousPeriod,
          options.comparisonOptions,
        )
      : undefined;

  return {
    interval,
    points,
    periodComparison,
  };
}
