# Compliance Evidence Retention, QA Remediation & Audit Correlation (ISSUE-520, ISSUE-521, ISSUE-528, ISSUE-541)

Application-level compliance workflows for evidence retention, conflict resolution, migration planning, QA remediation root cause analysis, and cross-decision audit trail querying & correlation.

## Run

```bash
npx ts-node examples/compliance/index.ts
npx ts-node examples/compliance/investigation-report.ts          # ISSUE-541 terminal report
npx ts-node examples/compliance/investigation-report.ts --json   # ISSUE-541 JSON output
npx jest tests/compliance/ --coverage=false
```

## ISSUE-528: Stellar Transaction Compliance Evidence QA Remediation Root Cause Analysis and Corrective Action Effectiveness Monitor

| File | Responsibility |
| --- | --- |
| `types.ts` | Shared models for root cause investigations, contributing factors, corrective actions, success criteria, and effectiveness evaluations |
| `root-cause-analysis.ts` | Root cause investigation lifecycle, symptom vs contributing factor vs root cause distinction, configurable categories, validation, and failure handling |
| `finding-correlation.ts` | Historical finding correlation across evidence categories, severities, policy versions, workflow stages, and time windows |
| `corrective-action-planning.ts` | Corrective action planning with multiple actions per root cause, owners, expected outcomes, target dates, and approval status |
| `remediation-effectiveness.ts` | Before-and-after QA metrics, recurrence rate calculation, observation windows, and insufficient-observation enforcement |
| `qa-regression-monitor.ts` | Regression monitoring against historical root causes, policy/workflow changes, and threshold alert generation |

## ISSUE-541: Stellar Transaction Compliance Audit Trail Query and Cross-Decision Correlation Engine

Application-level search, cross-decision correlation, relationship graph generation, inconsistent-outcome investigation, and deterministic reporting across compliance audit events. Reuses event structures from `decision-lifecycle/` (ISSUE-540) and runs completely offline on local or synthetic fixtures without live Stellar network access.

| File | Responsibility |
| --- | --- |
| `audit-correlation.ts` | Audit event & reference models, 8 relationship types, `@stellar/stellar-sdk` validation/canonicalization (`StrKey`, `Asset`), secret-seed rejection, and ISSUE-540 `fromLifecycleReader` adapter |
| `audit-query-engine.ts` | Structured audit queries across 10 dimensions with flat AND/OR combinators, nested `AND`/`OR`/`NOT` expressions, and decision summaries |
| `decision-correlation.ts` | Cross-decision correlation across transactions, accounts, assets, evidence, policy versions, reviewers, appeals, and remediations with documented confidence rules |
| `investigation-graph.ts` | In-memory typed entity/correlation graph (`decision`, `transaction`, `account`, `asset`, `evidence`, `policy`, `reviewer`) with relationship filtering, BFS depth limits, isolated node detection, hub identification, and JSON export |
| `outcome-consistency-check.ts` | Non-accusatory investigation candidate detection for divergent outcomes across similar transactions, shared evidence, same policy versions, and conflicting review approvals |
| `investigation-report.ts` | Deterministic JSON and terminal investigation reports plus runnable 7-scenario CLI demo |
| `fixtures/synthetic-audit-dataset.ts` | Deterministic offline synthetic fixtures (including ISSUE-540 `LifecycleEventStore` integration and incomplete/malformed records) |

### Query Filter Semantics (`audit-query-engine.ts`)

- **Within a multi-value field** (e.g. `decisionIds`, `eventTypes`, `decisionStates`): matches use **OR** (set membership).
- **Across populated fields in `AuditFilterCriteria`**: `combinator: 'AND'` (default) requires every populated field to match; `combinator: 'OR'` requires at least one populated field to match.
- **Nested boolean expressions (`AuditQueryExpression`)**: supports arbitrarily nested `{ operator: 'AND' | 'OR', conditions: [...] }` and `{ operator: 'NOT', condition: ... }`.

### Correlation Confidence & Non-Attribution Semantics

Confidence reflects **identifier match exactness** under documented rules — never an arbitrary risk score:

- **`high` (`exact_identifier`)**: exact 64-hex transaction hash, Ed25519 account public key, non-native `CODE:ISSUER` asset ID, `evidenceId@revisionId`, evidence `contentHash`, `appealId`, or `remediationId`.
- **`medium` (`composite_identifier`)**: same `evidenceId` across differing/missing revisions, same `policyId@version`, same `reviewerId`, or native `XLM` asset.
- **`low` (`metadata_attribute`)**: same asset code without matching issuer, or same `policyId` across different policy versions.

### Limitations

- Compliance decisions and audit trails are off-ledger application records; nothing here assumes compliance state is stored on the Stellar network.
- Transaction hashes and Ed25519 public keys are treated strictly as references, not proof of compliance status, account ownership, or legal identity.
- Shared attributes and divergent outcome candidates are leads for human investigation only and never prove wrongdoing or a compliance violation.
- Incomplete or malformed audit records emit explicit warnings and are never silently repaired.
