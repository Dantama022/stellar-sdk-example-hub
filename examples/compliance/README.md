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
