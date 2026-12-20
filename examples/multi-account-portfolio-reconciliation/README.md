# Stellar Multi-Account Portfolio Reconciliation and Balance Consistency Auditor

Reconciles observed Stellar ledger balances across multiple accounts against externally supplied expected balance records using decimal-safe (`BigInt` stroop) math and complete asset identities.

## Usage

```bash
npx ts-node examples/multi-account-portfolio-reconciliation/index.ts
```

## Features

- Account validation and bounded-concurrency collection (`account-collector.ts`)
- Validated expected balance ingestion (`expected-balance-loader.ts`)
- Decimal-safe reconciliation distinguishing unavailable accounts from zero balances (`balance-reconciler.ts`)
- Asset-segregated consolidated portfolio summary (`portfolio-analyzer.ts`)
- Snapshot-to-snapshot diffing (`snapshot-comparator.ts`)
- JSON and console reports (`report-generator.ts`)
