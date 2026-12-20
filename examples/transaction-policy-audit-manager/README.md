# Stellar Transaction Policy Versioning and Audit Trail Manager

Manages immutable versions of application-level transaction policies, detects policy changes, verifies SHA-256 content integrity, records evaluation history, reproduces historical decisions, and supports confirmed rollbacks without deleting history.

## Features

- Immutable policy version storage (`InMemoryPolicyStore` and atomic `JsonFilePolicyStore`)
- Policy diff engine detecting added, removed, and modified rules (`policy-diff.ts`)
- Deterministic canonical JSON serialization and SHA-256 integrity verification (`integrity-verifier.ts`)
- Evaluation history and deterministic reproduction (`evaluation-history.ts`)
- Explicit-confirmation rollback preserving all versions (`rollback-manager.ts`)
- JSON and console audit reports (`report-generator.ts`)

## Usage

```bash
npx ts-node examples/transaction-policy-audit-manager/index.ts
```

## Limitations

- Local JSON audit files can be modified by anyone with sufficient filesystem access.
- A SHA-256 hash detects modification but does not prove authorship or approval.
- Never stores private keys or automatically signs/submits transactions.
