# Stellar Transaction Policy Engine

Evaluates proposed Stellar transactions against configurable JSON policies before signing or submission.

> **Disclaimer:** This example implements configurable application-level technical safeguards. It does **not** perform legally sufficient AML, KYC, sanctions, or regulatory screening, and it never signs or submits transactions.

## Features

- Validated JSON policy configuration (`policy-validator.ts`, `policy-loader.ts`)
- Safe envelope inspection supporting regular and fee-bump transactions (`envelope-inspector.ts`)
- Decimal-safe (`BigInt` stroop) amount comparisons using complete asset identities (`native` or `CODE:ISSUER`)
- Deterministic rule evaluation supporting `allow`, `deny`, and `manual_review` outcomes plus warning-only rules
- Fail-closed pre-signing gate (`evaluateTransactionBeforeSigning`) so errors never silently become approvals
- Structured console and JSON reports (`report-generator.ts`)

## Usage

```bash
npx ts-node examples/transaction-policy-engine/index.ts
```

## Example Policy

```json
{
  "version": "1.0.0",
  "name": "treasury-testnet-policy",
  "rules": [
    { "id": "net-testnet", "type": "network_restriction", "allowedNetworks": ["testnet"] },
    { "id": "asset-xlm", "type": "allowed_assets", "assets": ["native"] },
    { "id": "max-xlm", "type": "max_payment_amount", "asset": "native", "maxAmount": "100.0000000" },
    { "id": "max-fee", "type": "max_fee", "maxFeeStroops": "1000" },
    { "id": "ops-payment", "type": "permitted_operations", "operations": ["payment"] }
  ]
}
```

## Limitations

- Envelope inspection counts attached signatures only; cryptographic signature verification is handled separately (see `examples/multisig-approval-coordinator/`).
- No cross-asset conversion is performed; limits match exact canonical asset identifiers.
- No secret keys are requested, stored, or exposed.
