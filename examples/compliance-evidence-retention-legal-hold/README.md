# Compliance Evidence Retention Expiration & Legal Hold Enforcement

Runnable example for ISSUE-519: defines per-category retention policies, calculates UTC expiration
dates with frozen assignments, manages application-level legal holds, and separates evidence
expiration from separately authorized deletion with an immutable audit trail.

Retention, legal holds, and deletion are application-level compliance controls, not Stellar ledger
features.

Run:

```bash
npx ts-node examples/compliance-evidence-retention-legal-hold/index.ts
npx jest tests/compliance-evidence-retention-legal-hold.test.ts --coverage=false
```
