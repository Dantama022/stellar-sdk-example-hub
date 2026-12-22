# Compliance Evidence Retention Examples (ISSUE-520 / ISSUE-521)

Application-level compliance workflows for evidence retention associated with Stellar transactions. Retention requirements depend on applicable legal and contractual obligations; nothing in these examples is a Stellar ledger capability or protocol feature.

## Run

```bash
npx ts-node examples/compliance/index.ts
npx jest tests/compliance-retention-policy-conflicts.test.ts --coverage=false
npx jest tests/compliance-retention-policy-migration.test.ts --coverage=false
```

## ISSUE-520: Retention Policy Conflict Detection and Resolution Engine

| File | Responsibility |
| --- | --- |
| `types.ts` | Shared models for policies, scopes, legal holds, evidence records, and assignment history |
| `retention-policy-matching.ts` | Deterministic scope matching with explanations, structural policy validation, and duplicate detection |
| `retention-policy-conflicts.ts` | Pairwise conflict classification (durations, bounds, scope overlap, versions, deletion eligibility, effective dates, legal holds) |
| `retention-conflict-resolution.ts` | Configurable resolution rules; unresolved conflicts force manual review; legal holds outrank deletion rules |
| `retention-policy-simulation.ts` | Non-mutating policy simulation, audit event trail, and JSON report generation |
| `retention-policy-impact.ts` | Policy comparison and per-record impact assessment (also consumed by ISSUE-521) |

Resolution rules are explicit configuration (`highest_policy_priority`, `longest_retention_wins`, `shortest_retention_wins`, `manual_review_required`); no universal precedence rule is assumed. Every applicable policy is preserved in the outcome, and active legal holds can never be overridden by ordinary retention rules.

## ISSUE-521: Retention Policy Impact Assessment and Migration Planner

| File | Responsibility |
| --- | --- |
| `retention-policy-impact.ts` | Current-vs-proposed policy comparison and evidence impact assessment (extended/shortened retention, deletion eligibility deltas, legal hold exceptions) |
| `retention-policy-migration.ts` | Deterministic dry-run migration plan generation grouped by impact category |
| `retention-migration-approval.ts` | Approval, cancellation, stale-plan detection, and safeguarded execution with partial-failure handling |
| `retention-migration-verification.ts` | Post-migration verification, reconciliation findings, and JSON report export |

Migration planning is fully separate from execution. Execution requires explicit approval, never deletes evidence, appends to (never overwrites) historical policy assignments, and skips records flagged for manual review or legal hold exceptions. Stale plans whose policies or evidence inputs changed after approval are rejected.

## Limitations

- All Stellar transaction hashes, accounts, networks, and evidence identifiers in the examples and tests are synthetic.
- The engines keep no database, scheduler, or notification provider dependency; callers inject timestamps for deterministic evaluation.
- Retention policy content itself is a legal/contractual question; these examples provide the evaluation machinery, not legal advice.
