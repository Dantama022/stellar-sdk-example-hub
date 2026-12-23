# Compliance Evidence Retention & QA Remediation Monitor (ISSUE-520, ISSUE-521, ISSUE-528)

Application-level compliance workflows for evidence retention, conflict resolution, migration planning, and QA Remediation Root Cause Analysis and Corrective Action Effectiveness Monitoring.

## Run

```bash
npx ts-node examples/compliance/index.ts
npx jest tests/compliance/root-cause-analysis.test.ts --coverage=false
npx jest tests/compliance/remediation-effectiveness.test.ts --coverage=false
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

## ISSUE-541: Audit Trail Query and Cross-Decision Correlation Engine

Application-level audit query/correlation over local compliance datasets (no on-chain assumptions).

Files:
- `audit-correlation.ts` (models)
- `audit-query-engine.ts` (filters: decisionId, tx hash, account, asset, evidence, policy version, reviewer, event type, state, time range; AND/OR semantics documented in code)
- `decision-correlation.ts` (shared tx/account/asset/evidence/policy/reviewer/appeal/remediation links with explanations)
- `investigation-graph.ts` (typed graph, depth/relationship filters, isolated/highly connected nodes, JSON export)
- `outcome-consistency-check.ts` (investigation candidates only; no violation assertions)
- `investigation-report.ts` (JSON + terminal report)

Run tests:
```bash
npx jest --runInBand --coverage=false tests/compliance/audit-query-engine.test.ts tests/compliance/decision-correlation.test.ts tests/compliance/investigation-graph.test.ts tests/compliance/outcome-consistency-check.test.ts
```

## ISSUE-542: Audit Data Quality and Referential Integrity Validator

Validates structural quality, referential integrity, lifecycle consistency, and Stellar reference syntax for local audit datasets.

Files: `audit-data-validator.ts`, `structural-validator.ts`, `referential-integrity.ts`, `lifecycle-consistency.ts`, `stellar-reference-validator.ts`, `duplicate-conflict-detector.ts`, `validation-report.ts`.

Notes:
- Stellar identifier checks are syntactic (StrKey/hash format) and do **not** prove on-chain existence.
- Supports `strict` and `warning` modes.

Run tests:
```bash
npx jest --runInBand --coverage=false tests/compliance/audit-data-validator.test.ts tests/compliance/referential-integrity.test.ts tests/compliance/lifecycle-consistency.test.ts tests/compliance/stellar-reference-validator.test.ts tests/compliance/duplicate-conflict-detector.test.ts
```

## ISSUE-543: Audit Dataset Versioning and Schema Migration Manager

Versioned audit manifests, deterministic migration planning/execution, verification, and rollback guidance. Original source datasets are preserved (cloned).

Files: `audit-schema-versioning.ts`, `schema-version-detector.ts`, `migration-registry.ts`, `migration-planner.ts`, `dataset-migrator.ts`, `migration-verifier.ts`, `migration-report.ts`.

Run tests:
```bash
npx jest --runInBand --coverage=false tests/compliance/schema-version-detector.test.ts tests/compliance/migration-planner.test.ts tests/compliance/dataset-migrator.test.ts tests/compliance/migration-verifier.test.ts
```

## ISSUE-544: Audit Dataset Lineage and Transformation Provenance Tracker

Tracks dataset/record lineage across validation/normalization/migration/reporting transformations with integrity checks and provenance reports.

Files: `dataset-provenance.ts`, `source-registry.ts`, `transformation-tracker.ts`, `record-lineage.ts`, `lineage-graph.ts`, `provenance-integrity.ts`, `provenance-report.ts`.

Notes:
- Provenance digests detect recorded metadata changes but do not provide tamper-proof storage or prove external source authenticity.

Run tests:
```bash
npx jest --runInBand --coverage=false tests/compliance/source-registry.test.ts tests/compliance/transformation-tracker.test.ts tests/compliance/record-lineage.test.ts tests/compliance/lineage-graph.test.ts tests/compliance/provenance-integrity.test.ts
```
