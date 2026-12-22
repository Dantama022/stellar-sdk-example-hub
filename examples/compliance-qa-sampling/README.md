# Compliance Evidence Review QA Sampling & Audit Selection Engine (ISSUE-526)

Selects completed compliance evidence reviews for independent quality assurance using random,
stratified, risk-weighted, targeted or time-window sampling. Every run records its configuration,
seed, population definition and selection rationale so it can be reproduced and audited.

> Application-level compliance QA only, not a Stellar protocol feature. Transaction hashes,
> evidence and reviewers in the examples are synthetic.

## Run

```bash
npx ts-node examples/compliance-qa-sampling/index.ts
npx jest tests/compliance-qa-sampling.test.ts tests/compliance-qa-risk-weighted-sampling.test.ts --coverage=false
```

## Files

| File                           | Responsibility                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| `types.ts`                     | Review records, data source, population, config, run, QA task and report models           |
| `qa-sampling-model.ts`         | `QaSamplingError`, seeded RNG, population construction, sample-size rules, fingerprinting |
| `qa-random-sampling.ts`        | Simple random and time-window sampling                                                    |
| `qa-stratified-sampling.ts`    | Proportional stratified sampling                                                          |
| `qa-risk-weighted-sampling.ts` | Risk-weighted (configurable weights) and targeted sampling                                |
| `qa-sampling.ts`               | `QaSamplingEngine` and `InMemoryReviewDataSource`                                         |
| `qa-assignment.ts`             | Independent QA reviewer assignment, reassignment and completion                           |
| `qa-sampling-reports.ts`       | Coverage report and audit export                                                          |

## Population

`ReviewDataSource.listReviews()` is the only data dependency. `buildPopulation` keeps records
whose status is in `includeStatuses` (default `completed`, so incomplete, withdrawn and
invalidated reviews are excluded with a reason), optionally filtered by category, completion
window and presence of a risk classification. Duplicate review IDs are an error. Counts are
grouped by category, outcome, policy version and risk. Original records are never modified.

## Reproducibility

- The RNG is mulberry32 seeded with the recorded `seed` (an integer in `[0, 2^32-1]`; anything else
  is `invalid_seed`).
- The population is sorted by `reviewId` before any draw, so the same records and seed give the same
  sample regardless of source order.
- Draws are without replacement, so a run cannot select the same review twice.
- `reproduce(runId)` re-runs a recorded run against the current source and reports whether the
  population changed and whether the selection is identical.
- Re-executing an existing `runId` fails with `duplicate_run`.

## Sample size

Give exactly one of `sampleSize` (positive integer) or `proportion` (in `(0, 1]`, rounded up).
If the request exceeds the eligible population, the whole population is selected and the run
records a note. Strategy options that do not belong to the chosen strategy (e.g. `riskWeights`
on `simple_random`) are rejected as `incompatible_config`.

## Risk weighting

`weight = classification weight + sum(indicator weights)` for `reviewerDisagreement`,
`policyConflict`, `missingDocumentation`, `previousQaFailure` and `complexDecision`. Weights are
configured separately from the sampling logic (`DEFAULT_RISK_WEIGHTS`). Records are drawn one at a
time with probability proportional to weight and removed. Zero-weight records are never selected,
and a record missing its risk classification fails with `missing_risk_classification`.

## Independence

`assignQaTasks` picks the least-loaded QA reviewer who passes `IndependenceRules`: not the
original reviewer (when `requireIndependence`), no declared conflict, and not on the same team
(when `separateTeams`). Tasks with no independent reviewer stay `unassigned` and are returned
with reasons. Assignment, reassignment and completion are recorded as task events.

## Population changes

The engine reads the source again before recording a run and compares sha256 fingerprints of the
eligible population; a change fails with `population_changed`.

## Limitations

- Coverage percentages are descriptive. Only `simple_random` and `stratified` runs are flagged as
  `statisticallyRepresentative`; risk-weighted and targeted samples are deliberately biased.
- Reviews that were not selected are not concluded to be compliant.
- No confidence intervals or error-rate estimates are produced.
