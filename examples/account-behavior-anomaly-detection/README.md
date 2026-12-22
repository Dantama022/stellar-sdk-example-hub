# Stellar Account Transaction Behavior Baseline and Anomaly Detection Engine

Analyzes historical Stellar account activity using transparent, deterministic statistical rules to establish a baseline and flag unusual activity.

> **Disclaimer:** Findings are statistical deviations, not proof of fraud or account compromise.

## Usage

```bash
npx ts-node examples/account-behavior-anomaly-detection/index.ts
```

## Features

- Read-only activity normalization, filtering, and deduplication (`activity-collector.ts`)
- Per-asset behavior feature extraction (`feature-extractor.ts`)
- Configurable baseline windows with insufficient-data warnings (`baseline-builder.ts`)
- Explainable anomaly rules for frequency spikes, per-asset amount outliers, new counterparties, and config changes (`anomaly-detector.ts`)
- Console and JSON report export (`report-generator.ts`)
