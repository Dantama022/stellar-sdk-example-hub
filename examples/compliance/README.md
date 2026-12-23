# Compliance Evidence Retention, QA Remediation & Disaster Recovery (ISSUE-520, ISSUE-521, ISSUE-528, ISSUE-546–549)

Application-level compliance workflows for evidence retention, conflict resolution, migration planning, QA remediation root cause analysis, and offline backup, disaster recovery readiness, recovery drills, and post-drill regression analysis.

## Run

```bash
# ISSUE-520 & ISSUE-521
npx ts-node examples/compliance/index.ts

# ISSUE-528
npx jest tests/compliance/root-cause-analysis.test.ts --coverage=false
npx jest tests/compliance/remediation-effectiveness.test.ts --coverage=false

# ISSUE-546: Backup, verification, recovery planning & restoration
npx ts-node examples/compliance/backup-recovery.ts
npx jest tests/compliance/backup-planner.test.ts tests/compliance/backup-creator.test.ts tests/compliance/backup-integrity-verifier.test.ts tests/compliance/recovery-planner.test.ts tests/compliance/dataset-restorer.test.ts tests/compliance/recovery-validator.test.ts --coverage=false

# ISSUE-547: DR readiness, freshness, RPO/RTO & coverage
npx ts-node examples/compliance/dr-readiness.ts
npx jest tests/compliance/dr-freshness-evaluator.test.ts tests/compliance/dr-rpo-rto-evaluator.test.ts tests/compliance/dr-coverage-analyzer.test.ts tests/compliance/dr-redundancy-checker.test.ts tests/compliance/dr-readiness-evaluator.test.ts --coverage=false

# ISSUE-548: Recovery drill orchestration, safety controls & checkpoints
npx ts-node examples/compliance/recovery-drill.ts
npx jest tests/compliance/drill-safety-guard.test.ts tests/compliance/drill-checkpoint-store.test.ts tests/compliance/drill-orchestrator.test.ts tests/compliance/drill-resumption.test.ts tests/compliance/drill-report.test.ts --coverage=false

# ISSUE-549: Drill results analysis, remediation tracking & regressions
npx ts-node examples/compliance/drill-analysis.ts
npx jest tests/compliance/drill-failure-classifier.test.ts tests/compliance/drill-results-analyzer.test.ts tests/compliance/drill-remediation-tracker.test.ts tests/compliance/drill-remediation-effectiveness.test.ts tests/compliance/drill-regression-detector.test.ts --coverage=false