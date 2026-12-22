import { Rng, drawWithoutReplacement, groupKey } from './qa-sampling-model';
import { PopulationGrouping, ReviewRecord, Selection } from './types';

/**
 * Proportional allocation (largest remainder, ties by stratum name), then random draws
 * within each stratum. Strata with zero allocation are reported as uncovered by the report.
 */
export function allocateStrata(sizes: Map<string, number>, k: number): Map<string, number> {
  const total = [...sizes.values()].reduce((s, n) => s + n, 0);
  const target = Math.min(k, total);
  const keys = [...sizes.keys()].sort();
  const alloc = new Map<string, number>();
  const rema: [string, number][] = [];
  let used = 0;
  for (const key of keys) {
    const exact = (sizes.get(key)! / total) * target;
    const base = Math.floor(exact);
    alloc.set(key, base);
    used += base;
    rema.push([key, exact - base]);
  }
  rema.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (let i = 0; used < target; i++) {
    const key = rema[i % rema.length][0];
    if (alloc.get(key)! < sizes.get(key)!) {
      alloc.set(key, alloc.get(key)! + 1);
      used++;
    }
  }
  return alloc;
}

export function stratifiedSample(
  records: ReviewRecord[],
  k: number,
  rng: Rng,
  by: PopulationGrouping = 'category',
): Selection[] {
  const strata = new Map<string, ReviewRecord[]>();
  for (const r of records) strata.set(groupKey(r, by), [...(strata.get(groupKey(r, by)) ?? []), r]);
  const alloc = allocateStrata(new Map([...strata].map(([key, rs]) => [key, rs.length])), k);
  const out: Selection[] = [];
  for (const key of [...strata.keys()].sort()) {
    const n = alloc.get(key)!;
    for (const r of drawWithoutReplacement(strata.get(key)!, n, rng)) {
      out.push({
        reviewId: r.reviewId,
        stratum: `${by}:${key}`,
        rationale: `stratified by ${by}: ${n} of ${strata.get(key)!.length} in "${key}"`,
      });
    }
  }
  return out;
}
