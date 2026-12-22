# Compliance Evidence Quality Scoring & Reliability Assessment

Runnable example for ISSUE-517: evaluates Stellar transaction compliance evidence across seven
configurable quality dimensions (completeness, freshness, source provenance, integrity,
consistency, relevance, traceability), produces explainable scores and review statuses, and emits
remediation recommendations with JSON and Markdown reports.

Run:

```bash
npx ts-node examples/compliance-evidence-quality-scoring/index.ts
npx jest tests/compliance-evidence-quality-scoring.test.ts --coverage=false
```

Scores are application-level reliability assessments, not Stellar ledger attestations.
