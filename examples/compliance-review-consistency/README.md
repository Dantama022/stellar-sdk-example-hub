# Compliance Evidence Review Decision Consistency & Inter-Reviewer Agreement Analyzer (ISSUE-525)

Compares compliance evidence review decisions across reviewers, detects and explains
disagreements, calculates agreement metrics (including Cohen's kappa where it is valid) and
supports independent adjudication that never overwrites the original decisions.

> Application-level compliance quality assurance only. Review decisions are not Stellar ledger
> facts. All reviewers, evidence and rationales here are synthetic.

## Run

```bash
npx ts-node examples/compliance-review-consistency/index.ts
npx jest tests/compliance-review-decision-consistency.test.ts tests/compliance-reviewer-agreement-metrics.test.ts --coverage=false
```

## Files

| File                               | Responsibility                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `types.ts`                         | `ReviewDecision` (the documented decision structure), outcomes, groups, disagreements, metrics, cases, report |
| `review-decision-consistency.ts`   | Validation, `ComparisonCriteria` defaults, comparable grouping, `ReviewConsistencyError`                      |
| `review-disagreement-detection.ts` | Disagreement detection and per-category consistency analysis                                                  |
| `reviewer-agreement-metrics.ts`    | Agreement metrics and Cohen's kappa                                                                           |
| `review-adjudication.ts`           | `AdjudicationManager`: flag, assign an independent adjudicator, decide, close                                 |
| `review-consistency-report.ts`     | JSON report with decision and adjudication history                                                            |

## Decision structure

`ReviewDecision` carries review, evidence and reviewer IDs; outcome (`approved_for_retention`,
`recommended_for_archival`, `additional_information_required`, `escalated_for_specialist`,
`rejected_invalid`); category; timestamp; policy ID and version; rationale; optional `confidence`
(0-1); supporting evidence refs; status (`completed`, `draft`, `withdrawn`); and optional
`evidenceComplete`.

## Grouping (`ComparisonCriteria`)

- `groupBy: 'evidence'` compares decisions on the same evidence record; `'category'` compares
  decisions on similar evidence within a category.
- `samePolicyVersionOnly` splits groups by policy version. When off, groups that mix versions are
  marked `mixedPolicyVersions` and produce a `policy_version_mismatch` disagreement.
- Drafts and withdrawn decisions are excluded with a reason. A reviewer's repeat decision on the
  same evidence keeps only the latest; the earlier one is listed as superseded.

## Disagreements

`outcome_conflict`, `retention_conflict` (retain vs archive), `completeness_conflict`,
`policy_version_mismatch`, `insufficient_rationale` (below `minRationaleLength` or no supporting
refs when `requireSupportingRefs`) and `recurring_category_disagreement` (at least
`recurringThreshold` disagreeing groups in a category). Each has an explanation string.

## Metrics and statistical limitations

- Only groups with at least two distinct reviewers are comparable.
- `exactAgreementPct` is the share of comparable groups with one unanimous outcome.
  Reviewer agreement is pairwise. Below `minComparableGroups`, percentages are omitted and
  `status` is `insufficient_sample`.
- Cohen's kappa is computed only for two distinct reviewers, over evidence both rated, decided
  under the same policy ID and version (other pairs are counted in `excludedPairs`). It treats
  outcomes as nominal categories and is not computed when there are fewer than `minKappaPairs`
  pairs (`insufficient_sample`), when all shared items mix policy versions (`incompatible`), or
  when expected agreement is 1 (`degenerate`; kappa is mathematically undefined).
- Kappa is sensitive to outcome prevalence: high raw agreement can still give a low kappa when
  one outcome dominates.
- With only two reviewers per group nobody holds a minority outcome, so the pattern is `mixed`:
  the divergence cannot be attributed to either reviewer.
- Agreement is not proof of correctness. Consistency patterns
  (`possible_policy_ambiguity`, `concentrated_on_one_reviewer`, `mixed`) are prompts for
  investigation, never evidence of misconduct or a measure of competence.

## Adjudication

Cases move `open -> assigned -> resolved -> closed`. The adjudicator cannot be one of the
original reviewers. The decision records confirmed and overridden review IDs plus a reason.
Original decisions are frozen copies and remain unchanged in the report. Flagging an
already-open disagreement and deciding a case twice both fail with `duplicate_adjudication`.
