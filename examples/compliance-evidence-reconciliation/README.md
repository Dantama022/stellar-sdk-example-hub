# Cross-Source Compliance Evidence Reconciliation

Runnable example for ISSUE-516: normalizes compliance evidence from Horizon, Soroban RPC, and
application databases, matches related records, evaluates consistency and freshness, manages
conflicts with explainable manual decisions, preserves reconciliation history, and emits JSON and
Markdown reports.

Run:

```bash
npx ts-node examples/compliance-evidence-reconciliation/index.ts
npx jest tests/compliance-evidence-reconciliation.test.ts --coverage=false
```

All fixtures are deterministic and application-level; reconciliation findings are not Stellar ledger
attestations and do not authenticate off-chain records.
