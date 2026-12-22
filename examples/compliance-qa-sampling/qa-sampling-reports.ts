import { QA_SAMPLING_NOTICE } from './qa-sampling-model';
import { CoverageReport, QaTaskStatus, SamplingRun } from './types';

function tally(run: SamplingRun, key: 'category' | 'risk' | 'reviewerId') {
  const selected = new Set(run.selected.map((s) => s.reviewId));
  const out: Record<string, { eligible: number; selected: number }> = {};
  for (const r of [...run.populationIndex].sort((a, b) => a[key].localeCompare(b[key]))) {
    const e = (out[r[key]] ??= { eligible: 0, selected: 0 });
    e.eligible++;
    if (selected.has(r.reviewId)) e.selected++;
  }
  return out;
}

export function generateCoverageReport(run: SamplingRun, now: string): CoverageReport {
  const byCategory = tally(run, 'category');
  const byRisk = tally(run, 'risk');
  const byReviewer = tally(run, 'reviewerId');
  const uncovered = [
    ...Object.entries(byCategory)
      .filter(([, v]) => !v.selected)
      .map(([k]) => `category:${k}`),
    ...Object.entries(byRisk)
      .filter(([, v]) => !v.selected)
      .map(([k]) => `risk:${k}`),
  ];
  const qaStatus: Record<QaTaskStatus, number> = { unassigned: 0, assigned: 0, completed: 0 };
  for (const t of run.tasks) qaStatus[t.status]++;
  const total = run.population.totalEligible;
  return {
    runId: run.runId,
    generatedAt: now,
    notice: QA_SAMPLING_NOTICE,
    strategy: run.strategy,
    statisticallyRepresentative: run.strategy === 'simple_random' || run.strategy === 'stratified',
    totalEligible: total,
    totalSelected: run.selected.length,
    coveragePct: total ? Math.round((run.selected.length / total) * 10000) / 100 : 0,
    byCategory,
    byRisk,
    byReviewer,
    uncoveredGroups: uncovered,
    qaStatus,
  };
}

/** Audit export: everything needed to reproduce and review the run, with references only. */
export function exportSamplingRun(run: SamplingRun) {
  return {
    runId: run.runId,
    executedAt: run.executedAt,
    strategy: run.strategy,
    configuration: run.config,
    seed: run.seed,
    populationDefinition: {
      criteria: run.population.criteria,
      totalEligible: run.population.totalEligible,
      fingerprint: run.population.fingerprint,
      excluded: run.population.excluded,
      groups: run.population.groups,
    },
    requestedSize: run.requestedSize,
    selectedReviewIds: run.selected.map((s) => s.reviewId),
    selections: run.selected,
    notes: run.notes,
    assignments: run.tasks.map((t) => ({
      taskId: t.taskId,
      reviewId: t.reviewId,
      originalReviewerId: t.originalReviewerId,
      qaReviewerId: t.qaReviewerId,
      status: t.status,
      events: t.events,
    })),
    qaCompletion: {
      completed: run.tasks.filter((t) => t.status === 'completed').length,
      total: run.tasks.length,
    },
    notice: QA_SAMPLING_NOTICE,
  };
}
