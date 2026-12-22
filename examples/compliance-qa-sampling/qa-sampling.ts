import {
  QaSamplingError,
  buildPopulation,
  createSeededRng,
  resolveSampleSize,
  validateSeed,
} from './qa-sampling-model';
import { simpleRandomSample, timeWindowSample } from './qa-random-sampling';
import { stratifiedSample } from './qa-stratified-sampling';
import { riskWeightedSample, targetedSample } from './qa-risk-weighted-sampling';
import {
  PopulationCriteria,
  ReviewDataSource,
  ReviewRecord,
  SamplingConfig,
  SamplingPopulation,
  SamplingRun,
  Selection,
} from './types';

export class InMemoryReviewDataSource implements ReviewDataSource {
  constructor(private records: ReviewRecord[]) {}
  listReviews(): ReviewRecord[] {
    return this.records.map((r) => ({ ...r }));
  }
  replace(records: ReviewRecord[]): void {
    this.records = records;
  }
}

const STRATEGY_OPTIONS: Record<SamplingConfig['strategy'], (keyof SamplingConfig)[]> = {
  simple_random: [],
  stratified: ['stratifyBy'],
  risk_weighted: ['riskWeights'],
  targeted: ['targetFlags'],
  time_window: ['window'],
};
const STRATEGY_ONLY: (keyof SamplingConfig)[] = [
  'stratifyBy',
  'riskWeights',
  'targetFlags',
  'window',
];

function checkCompatible(config: SamplingConfig): void {
  if (!STRATEGY_OPTIONS[config.strategy]) {
    throw new QaSamplingError('incompatible_config', `Unknown strategy "${config.strategy}"`);
  }
  const allowed = STRATEGY_OPTIONS[config.strategy];
  const stray = STRATEGY_ONLY.filter((k) => config[k] !== undefined && !allowed.includes(k));
  if (stray.length) {
    throw new QaSamplingError(
      'incompatible_config',
      `${stray.join(', ')} not valid for ${config.strategy}`,
    );
  }
}

function select(config: SamplingConfig, population: SamplingPopulation, k: number): Selection[] {
  const rng = createSeededRng(config.seed);
  const rs = population.records;
  switch (config.strategy) {
    case 'simple_random':
      return simpleRandomSample(rs, k, rng, config.seed);
    case 'stratified':
      return stratifiedSample(rs, k, rng, config.stratifyBy);
    case 'risk_weighted':
      return riskWeightedSample(rs, k, rng, config.riskWeights);
    case 'targeted':
      return targetedSample(rs, k, rng, config);
    case 'time_window':
      return timeWindowSample(rs, k, rng, config);
  }
}

/**
 * Runs and records QA sampling. The data source is read twice per run; if the eligible
 * population changes between reads the run is rejected rather than silently recorded.
 */
export class QaSamplingEngine {
  private readonly runs = new Map<string, SamplingRun>();

  constructor(
    private readonly source: ReviewDataSource,
    private readonly clock: () => string = () => new Date().toISOString(),
  ) {}

  execute(config: SamplingConfig, criteria: Partial<PopulationCriteria> = {}): SamplingRun {
    if (!config.runId?.trim())
      throw new QaSamplingError('incompatible_config', 'runId is required');
    if (this.runs.has(config.runId)) {
      throw new QaSamplingError(
        'duplicate_run',
        `Sampling run "${config.runId}" already executed; use a new runId or reproduce()`,
      );
    }
    validateSeed(config.seed);
    checkCompatible(config);
    const { run } = this.compute(config, criteria);
    this.runs.set(run.runId, run);
    return run;
  }

  /** Re-runs a recorded run against the current data source without storing it. */
  reproduce(runId: string): {
    identical: boolean;
    populationChanged: boolean;
    selectedReviewIds: string[];
  } {
    const original = this.getRun(runId);
    const populationNow = buildPopulation(this.source.listReviews(), original.population.criteria);
    const populationChanged = populationNow.fingerprint !== original.population.fingerprint;
    const selected = populationNow.totalEligible
      ? select(
          original.config,
          populationNow,
          resolveSampleSize(original.config, populationNow.totalEligible),
        ).map((s) => s.reviewId)
      : [];
    const before = original.selected.map((s) => s.reviewId);
    return {
      identical:
        !populationChanged &&
        selected.length === before.length &&
        selected.every((id, i) => id === before[i]),
      populationChanged,
      selectedReviewIds: selected,
    };
  }

  getRun(runId: string): SamplingRun {
    const run = this.runs.get(runId);
    if (!run) throw new QaSamplingError('not_found', `Unknown sampling run "${runId}"`);
    return run;
  }

  listRuns(): SamplingRun[] {
    return [...this.runs.values()];
  }

  private compute(
    config: SamplingConfig,
    criteria: Partial<PopulationCriteria>,
  ): { run: SamplingRun } {
    const population = buildPopulation(this.source.listReviews(), criteria);
    if (!population.totalEligible) {
      throw new QaSamplingError(
        'empty_population',
        'No eligible reviews match the population criteria',
      );
    }
    const k = resolveSampleSize(config, population.totalEligible);
    const selected = select(config, population, k);
    const ids = new Set(selected.map((s) => s.reviewId));
    if (ids.size !== selected.length) {
      throw new QaSamplingError('duplicate_review', 'Strategy produced a duplicate selection');
    }
    const notes: string[] = [];
    if (selected.length < Math.min(k, population.totalEligible)) {
      notes.push(
        `Requested ${k}; only ${selected.length} record(s) qualified under ${config.strategy}.`,
      );
    } else if (k > population.totalEligible) {
      notes.push(
        `Requested ${k} but only ${population.totalEligible} eligible; the whole population was selected.`,
      );
    }
    if (config.strategy === 'risk_weighted' || config.strategy === 'targeted') {
      notes.push(
        'Selection is intentionally biased toward risk; do not treat it as a representative random sample.',
      );
    }

    const recheck = buildPopulation(this.source.listReviews(), criteria);
    if (recheck.fingerprint !== population.fingerprint) {
      throw new QaSamplingError(
        'population_changed',
        'Eligible population changed during sampling; re-run with a fresh runId',
      );
    }

    const executedAt = this.clock();
    const byId = new Map(population.records.map((r) => [r.reviewId, r]));
    const { records, ...populationMeta } = population;
    return {
      run: {
        runId: config.runId,
        strategy: config.strategy,
        config: structuredClone(config),
        seed: config.seed,
        population: populationMeta,
        populationIndex: records.map((r) => ({
          reviewId: r.reviewId,
          reviewerId: r.reviewerId,
          category: r.category,
          risk: r.riskClassification ?? 'unclassified',
        })),
        requestedSize: k,
        selected,
        notes,
        executedAt,
        tasks: selected.map((s, i) => ({
          taskId: `${config.runId}-qa-${i + 1}`,
          runId: config.runId,
          reviewId: s.reviewId,
          originalReviewerId: byId.get(s.reviewId)!.reviewerId,
          status: 'unassigned',
          events: [
            {
              sequence: 0,
              at: executedAt,
              actorId: 'sampling-engine',
              action: 'created',
              reason: s.rationale,
            },
          ],
        })),
      },
    };
  }
}
