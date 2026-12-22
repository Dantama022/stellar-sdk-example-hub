import { QaSamplingError, Rng, drawWithoutReplacement } from './qa-sampling-model';
import { ReviewRecord, SamplingConfig, Selection } from './types';

export function simpleRandomSample(
  records: ReviewRecord[],
  k: number,
  rng: Rng,
  seed: number,
): Selection[] {
  return drawWithoutReplacement(records, k, rng).map((r, i) => ({
    reviewId: r.reviewId,
    rationale: `simple random draw ${i + 1} of ${Math.min(k, records.length)} (seed ${seed})`,
  }));
}

/** Simple random sampling restricted to reviews completed inside `config.window`. */
export function timeWindowSample(
  records: ReviewRecord[],
  k: number,
  rng: Rng,
  config: SamplingConfig,
): Selection[] {
  if (!config.window)
    throw new QaSamplingError('incompatible_config', 'time_window strategy needs config.window');
  const from = Date.parse(config.window.from);
  const to = Date.parse(config.window.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
    throw new QaSamplingError(
      'incompatible_config',
      'config.window must be a valid from <= to range',
    );
  }
  const inWindow = records.filter((r) => {
    const t = Date.parse(r.completedAt);
    return t >= from && t <= to;
  });
  return drawWithoutReplacement(inWindow, k, rng).map((r) => ({
    reviewId: r.reviewId,
    rationale: `random draw within ${config.window!.from}..${config.window!.to} (seed ${config.seed})`,
  }));
}
