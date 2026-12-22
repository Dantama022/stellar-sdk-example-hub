# Stellar Transaction Workflow Compliance Incident Response & Remediation Coordinator (ISSUE-502)

Coordinates structured incident response from compliance alerts through investigation, evidence correlation, remediation planning, multi-approver authorization, controlled idempotent execution, independent verification, and auditable closure/reopening.

## Run

```bash
npx ts-node examples/compliance-incident-response/index.ts
npx jest tests/compliance-incident-response.test.ts --coverage=false
```

## Architecture

| File | Responsibility |
| --- | --- |
| `types.ts` | Typed models for incidents, tasks, evidence correlation, remediation plans, approvals, executions, verifications, and reports |
| `incident-model.ts` | Validation, timeline recording, and secret/parameter sanitization |
| `incident-classifier.ts` | Alert-to-incident classification and authorized priority changes |
| `incident-creator.ts` | Alert-grouped incident creation (preventing duplicates) and manual creation |
| `investigation-manager.ts` | Investigation task creation, assignment/reassignment, findings, and unresolved questions |
| `evidence-correlator.ts` | Read-only correlation across workflow, policy, transaction, and account with provenance tracking |
| `remediation-planner.ts` | Remediation plan validation (prerequisites, risks, verification criteria, rollback guidance) |
| `remediation-approval.ts` | Role-based single/multi-approver policies, expiration, rejections, and withdrawals |
| `remediation-executor.ts` | Provider-independent `RemediationExecutor`, `MockRemediationExecutor`, idempotency, and approval/high-impact enforcement |
| `remediation-verifier.ts` | Independent verification tracking (`successful`, `failed`, `inconclusive`) |
| `incident-lifecycle.ts` | Closure enforcement (open tasks + mandatory verification) and authorized reopening |
| `incident-report.ts` | Structured `IncidentReport` and terminal formatter |
| `index.ts` | Public exports and runnable end-to-end demonstration |

## Safeguards & Limitations

- **No Automatic Irreversible Ledger Actions**: Remediation actions are application-level governance operations (`MockRemediationExecutor` by default). High-impact actions require explicit `highImpactConfirmed: true` and valid non-expired approvals.
- **No Private Keys in Incident Logs**: `sanitizeParameters` and `sanitizeString` strip secret keys, seeds (`S...`), passwords, and raw XDR from incident timelines and execution logs.
- **Original Evidence Preserved**: `correlateIncidentEvidence` records `original_alert_evidence` vs `investigator_finding` provenance and immutable snapshot hashes without mutating source evidence.
