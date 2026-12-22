# Stellar Transaction Workflow Compliance Evidence Analytics & Reporting Dashboard (ISSUE-500)

Aggregates, analyzes, and visualizes application-level compliance evidence generated across Stellar transaction workflows into structured metrics, trends, policy version comparisons, and access-controlled reports.

## Run

```bash
npx ts-node examples/transaction-evidence-analytics/index.ts
npx jest tests/transaction-evidence-analytics.test.ts --coverage=false
```

## Architecture

| File | Responsibility |
| --- | --- |
| `types.ts` | Typed models for analytics reports, periods, metrics, integrity, and access control |
| `analytics-model.ts` | Validation functions and `STANDARD_METRIC_DEFINITIONS` across all 7 categories |
| `evidence-aggregator.ts` | Deduplication and multi-dimension aggregation (`policy_version`, `workflow_type`, `evaluation_decision`, `evidence_category`, `environment`, `time_period`) |
| `metric-calculator.ts` | Reusable count, percentage, ratio, min/max/average, and distribution calculators with empty/small-sample guards |
| `trend-analyzer.ts` | Daily, weekly, and monthly time-series generation and period-over-period comparisons |
| `policy-comparator.ts` | Policy version comparison, transition points, and sample-size comparability checks |
| `integrity-analytics.ts` | Integrity verification breakdown (`valid`, `invalid`, `incomplete`, `unverifiable`, `missing_verification`), repeated failures, archival/restoration, and retention |
| `access-filter.ts` | Reporting filters, role-based sensitivity enforcement, small-cell suppression, and metadata redaction |
| `dashboard-summary.ts` | Orchestrates all analytics engines into a `DashboardSummary` with full data provenance |
| `report-generator.ts` | Machine-readable JSON export and human-readable terminal dashboard report |
| `index.ts` | Public exports and runnable demonstration |

## Metric Categories & Definitions

Every metric explicitly defines its **numerator**, **denominator**, **unit**, and **scope** (`application_compliance` vs `stellar_ledger_reference`):

- `policy_evaluation`: `total_workflows_evaluated`, `policy_approval_rate`, `policy_rejection_rate`, `policy_manual_review_rate`, `evaluation_duration_avg_ms`
- `authorization`: `authorization_completion_rate`
- `transaction_submission`: `submission_rate`
- `ledger_outcome`: `ledger_confirmation_rate` (scoped as `stellar_ledger_reference`)
- `evidence_integrity`: `evidence_completeness_rate`, `integrity_valid_rate`, `integrity_failure_rate`
- `evidence_retention`: `retention_preservation_hold_count`
- `access_activity`: `total_access_events`, `unauthorized_access_attempt_count`

## Access Controls & Redaction

- Enforces role-based sensitivity limits (`viewer` <= `public`, `auditor` <= `internal`, `compliance_officer` <= `restricted`, `admin` <= `confidential`).
- Supports environment and policy allowlists, plus `minGroupSizeForBreakdown` to suppress small cells.
- Strips `sensitiveDetails` and redacts sensitive metadata keys (`secret`, `seed`, `token`, `xdr`, `envelope`, `ssn`, `email`, etc.) and Stellar secret-seed patterns before aggregation or export.

## Limitations (Important)

- **Application Metrics ≠ Ledger Execution**: Policy approvals and workflow metrics measure internal application governance only. They do **not** prove Stellar transaction execution, ledger finality, or regulatory compliance.
- **Missing Data ≠ Compliance**: Incomplete evidence packages and `missing_verification` records are tracked separately from `valid` and `invalid` outcomes and flagged in trend comparisons (`inconclusive_incomplete_data`).
- **Statistical Comparison ≠ Policy Proof**: Differences between policy versions include sample sizes and comparability warnings and do not prove policy correctness or failure.
- **Bounded Windows**: Reporting periods are bounded (default max 366 days) to keep aggregations predictable.
