# Compliance Evidence Lifecycle Traceability & Audit Timeline

Runnable example for ISSUE-518: creates an immutable, chronological audit timeline connecting
Stellar transaction, account, ledger, and contract evidence to application-level lifecycle events
and explicitly ledger-verified facts.

Application-generated lifecycle events and off-chain evidence are never implied to be authenticated
by the Stellar network; only `ledger_verified` facts carry ledger proof metadata.

Run:

```bash
npx ts-node examples/compliance-evidence-lifecycle-traceability/index.ts
npx jest tests/compliance-evidence-lifecycle-traceability.test.ts --coverage=false
```
