# Stellar Account Transaction Dependency Graph and Fund Flow Visualizer

Reconstructs directed transfer graphs from historical Stellar operations while preserving complete asset identities and transaction evidence references.

> **Disclaimer:** Observed ledger transfers do not imply common ownership, real-world identity, or suspicious behavior.

## Usage

```bash
npx ts-node examples/transaction-fund-flow-graph/index.ts
```

## Exports

- JSON graph (`nodes`, `edges`, `evidence`, `cycles`)
- Mermaid flowchart (`exportGraphAsMermaid`)
- Console summary (`formatGraphSummaryAsConsole`)
